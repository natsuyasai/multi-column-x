package com.natsuyasai.multicolumnx.column

import android.annotation.SuppressLint
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.bridge.ApiRateLimitBridge
import com.natsuyasai.multicolumnx.bridge.MediaPopupBridge
import com.natsuyasai.multicolumnx.bridge.VideoDownloadRequestBridge
import com.natsuyasai.multicolumnx.bridge.exposeBridge
import com.natsuyasai.multicolumnx.bridge.shouldExposeBridge
import com.natsuyasai.multicolumnx.media.MediaLayerHost
import com.natsuyasai.multicolumnx.util.UiThread
import com.natsuyasai.multicolumnx.util.cssPxToPx
import com.natsuyasai.multicolumnx.web.WebViewFactory
import com.natsuyasai.multicolumnx.web.detachAndDestroy
import java.util.concurrent.ConcurrentHashMap

/**
 * カラム WebView（メイン UI の上に重なるネイティブ WebView）の作成・表示・破棄と、
 * 指の操作の観測・描画プロセスの異常終了からの復旧を管理する。
 * JNI スレッドから呼ばれる入口は [UiThread] で UI スレッドへ同期する。管理表は UI スレッドからのみ操作する。
 *
 * @param contentRoot 画面全体（content）の FrameLayout。Activity の初期化後でないと取れないため、呼び出し時に取得する
 * @param windowWidth 画面（ウィンドウ）の幅 px。呼び出し時に取得する
 * @param isDestroyed 画面が破棄済みか
 * @param cssScale メイン UI の CSS px を px へ変換する倍率。UI スレッドで呼び出す
 * @param restoreOverlayOrder View の重なり順の不変条件を復元する（MainActivity が保持する）
 */
class ColumnWebViewManager(
  private val webViewFactory: WebViewFactory,
  private val mediaLayerHost: MediaLayerHost,
  private val uiThread: UiThread,
  private val contentRoot: () -> FrameLayout,
  private val windowWidth: () -> Int,
  private val isDestroyed: () -> Boolean,
  private val restoreOverlayOrder: () -> Unit,
  private val cssScale: () -> Float,
) {
  private val columnWebViews = ConcurrentHashMap<String, WebView>()

  // 現在表示中のカラム WebView の ID（showColumnWebView 呼び出し時に更新）。
  // 戻るボタン時の canGoBack 判定に使う。UI スレッドからのみアクセスする。
  private var activeColumnWebViewId: String? = null

  // 指で操作されたカラムを選択中にするかの判定（全カラムで共有）。UI スレッドからのみアクセスする。
  private val columnTouchResolver = ColumnTouchResolver()

  // カラムの描画プロセスが落ちたとき、Rust（→ React）へ作り直しを要求するタイミングを決める。
  // 背面で落ちた分は前面に戻るまで保留する。UI スレッドからのみ操作する。
  private val columnRendererRecovery =
    ColumnRendererRecovery { AppBridge.onColumnRendererGone(it) }

  // カラム WebView を content FrameLayout のオーバーレイとして追加する。
  // メイン React WebView の上に重なり、タブバー分の高さを残す。
  // Profile API 対応端末はプロファイルで分離。非対応端末は loadUrl 前に Cookie を設定する。
  fun createColumnWebView(
    id: String,
    url: String,
    widthDp: Int,
    heightDp: Int,
    initScript: String,
    visible: Boolean,
    accountId: String,
  ) {
    // 破棄済みの画面には作らない。カラムは新しい画面のメイン UI が起動時に作り直す
    if (isDestroyed()) return
    uiThread.runOnUiThreadSync {
      if (isDestroyed()) return@runOnUiThreadSync
      // React WebView がリロードされても native WebView は残存するため、
      // 同一 id が既に存在する場合は再作成・再ロードをスキップする。
      // 位置・表示は後続の resize_column_webview（setActiveColumn）が確定させる。
      if (columnWebViews.containsKey(id)) {
        Log.d(TAG, "createColumnWebView: $id already exists, skipping reload")
        return@runOnUiThreadSync
      }
      // 以前に保留した作り直しの要求は、この作成で不要になる
      columnRendererRecovery.forget(id)

      val (webView, profileApplied) =
        webViewFactory.newConfiguredWebView(initScript, accountId, "column $id").also { (wv, _) ->
          wv.webViewClient = webViewFactory.newLinkWebViewClient(url)
          wv.webChromeClient = webViewFactory.newLinkWebChromeClient()
          wv.visibility = columnWebViewInitialVisibility(visible)
          // ネイティブ WebView には Tauri IPC が無いため、動画長押しメニューの
          // ダウンロード要求を Rust へ届けるブリッジを公開する（loadUrl 前に設定が必要）。
          // addJavascriptInterface はオリジン制約が無く任意のオリジンから呼べてしまうため、
          // オリジンを X 系ドメインに限定できる addWebMessageListener を使う。
          // 端末が非対応の場合は安全側に倒し、ブリッジ自体を公開しない。
          if (shouldExposeBridge(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))) {
            val videoDownloadBridge =
              VideoDownloadRequestBridge { payloadJson ->
                AppBridge.onVideoDownloadRequest(payloadJson)
              }
            exposeBridge(wv, VIDEO_DOWNLOAD_BRIDGE_JS_NAME) { videoDownloadBridge.handle(it) }

            // ネイティブ WebView には Tauri IPC が無いため、APIレート制限監視の
            // 報告を Rust へ届けるブリッジを公開する（loadUrl 前に設定が必要）。
            val apiRateLimitBridge =
              ApiRateLimitBridge(id) { label, payloadJson ->
                AppBridge.onApiRateLimitReport(label, payloadJson)
              }
            exposeBridge(wv, API_RATE_LIMIT_BRIDGE_JS_NAME) { apiRateLimitBridge.handle(it) }

            // 複数カラム表示中の画像・動画ポップアップ要求を Rust へ届けるブリッジ。
            // 送信元カラムは JS の申告でなく、ここで閉包に持つ id（= Rust のカラムラベル）を使う。
            val mediaPopupBridge =
              MediaPopupBridge(id, onRequest = { label, url ->
                AppBridge.onMediaPopupRequest(label, url)
              })
            exposeBridge(wv, MEDIA_POPUP_BRIDGE_JS_NAME) { mediaPopupBridge.handle(it) }
            mediaLayerHost.exposeMediaPreviewBridge(wv, id)
          } else {
            Log.w(TAG, "WEB_MESSAGE_LISTENER unsupported; column native bridge disabled ($id)")
          }
        }

      val scale = cssScale()
      val params = FrameLayout.LayoutParams(cssPxToPx(widthDp, scale), cssPxToPx(heightDp, scale))

      contentRoot().addView(webView, params)
      restoreOverlayOrder()
      columnWebViews[id] = webView
      attachColumnTouchListener(id, webView)
      // 最初の文書ロードに現在の複数カラム表示フラグを載せる（loadUrl より前に登録する）。
      mediaLayerHost.registerColumn(id)

      webViewFactory.loadUrlForAccount(webView, url, accountId, profileApplied)
    }
  }

  // カラム WebView への指の操作を観測して、操作されたカラムを Rust へ通知する。
  // スクロール・タップ・長押しは WebView が処理するため、取り消した操作の残り（recordMediaGesture）を
  // 除き、リスナーは false を返す。
  // id はカラムのラベル（column-<カラムID>）で、activeColumnWebViewId と同じ形式。
  // activeColumnWebViewId はここでは書き換えない（選択中カラムを決めるのは React で、
  // 切り替わった場合は showColumnWebView で更新される）。
  @SuppressLint("ClickableViewAccessibility")
  private fun attachColumnTouchListener(
    id: String,
    webView: WebView,
  ) {
    webView.setOnTouchListener { view, event ->
      val consumed = mediaLayerHost.recordMediaGesture(id, event)
      val touched =
        when (event.actionMasked) {
          MotionEvent.ACTION_DOWN -> onColumnTouchDown(id, view, event.x)
          MotionEvent.ACTION_UP -> columnTouchResolver.onUp(id)
          MotionEvent.ACTION_CANCEL -> {
            columnTouchResolver.onCancel(id)
            null
          }
          else -> null
        }
      touched?.let { AppBridge.onColumnTouched(it) }
      consumed
    }
  }

  private fun onColumnTouchDown(
    id: String,
    view: View,
    xInView: Float,
  ): String? {
    val location = IntArray(2)
    view.getLocationInWindow(location)
    // 端の領域はシステムのジェスチャー領域（戻るジェスチャーが始まる画面の左右端）。
    val gestures =
      ViewCompat.getRootWindowInsets(view)?.getInsets(WindowInsetsCompat.Type.systemGestures())
    return columnTouchResolver.onDown(
      columnId = id,
      activeColumnId = activeColumnWebViewId,
      xInWindow = location[0] + xInView,
      windowWidth = windowWidth(),
      leftEdgePx = gestures?.left ?: 0,
      rightEdgePx = gestures?.right ?: 0,
    )
  }

  // カラム WebView を削除する。
  fun removeColumnWebView(id: String) {
    uiThread.runOnUiThreadSync(cancelOnTimeout = false) {
      columnRendererRecovery.forget(id)
      destroyColumnWebView(id)
    }
  }

  // カラム WebView を画面から外して破棄し、管理表からも外す。UI スレッドから呼ぶこと。
  // 描画プロセスの死亡時にも使う（表に残すと createColumnWebView が「既に存在する」と判断して作り直さない）。
  private fun destroyColumnWebView(id: String) {
    forgetColumnState(id)
    columnWebViews[id]?.let { wv ->
      detachAndDestroy(contentRoot(), wv)
      columnWebViews.remove(id)
    }
  }

  /** カラムの指の記録・拡大表示の要求元・複数カラム表示フラグの登録を忘れる（WebView の破棄の前に呼ぶ）。 */
  fun forgetColumnState(id: String) {
    columnTouchResolver.forget(id)
    mediaLayerHost.forgetMediaSource(id)
    mediaLayerHost.unregisterColumn(id)
  }

  // カラム WebView を表示し、位置・サイズを更新する（xDp/yDp/widthDp/heightDp はメイン UI の CSS px）。
  // onResume() で JS タイマーを再開してから表示する。
  fun showColumnWebView(
    id: String,
    xDp: Int,
    yDp: Int,
    widthDp: Int,
    heightDp: Int,
  ) {
    uiThread.runOnUiThread {
      if (isDestroyed()) return@runOnUiThread
      activeColumnWebViewId = id
      columnWebViews[id]?.let { wv ->
        (wv.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
          val scale = cssScale()
          params.width = cssPxToPx(widthDp, scale)
          params.height = cssPxToPx(heightDp, scale)
          params.leftMargin = cssPxToPx(xDp, scale)
          params.topMargin = cssPxToPx(yDp, scale)
          wv.layoutParams = params
        }
        wv.onResume()
        // paused 中に評価されなかった可能性に備えて、表示時に現在値を再適用する。
        mediaLayerHost.reapplyColumn(id)
        wv.visibility = View.VISIBLE
        wv.requestLayout()
      }
    }
  }

  // カラム WebView を非表示にする（View.GONE でレイアウトから除外）。
  // onPause() で JS タイマーを停止し、非表示中のバックグラウンド API コールを抑制する。
  fun hideColumnWebView(id: String) {
    uiThread.runOnUiThread {
      // 隠すカラムが要求元なら、WebView を止める前に重ね表示を閉じて知らせる
      mediaLayerHost.sourceHidden(id)
      mediaLayerHost.forgetMediaGesture(id)
      columnWebViews[id]?.let { wv ->
        wv.onPause()
        wv.visibility = View.GONE
      }
    }
  }

  // カラム WebView で JavaScript を評価する。
  fun evalInColumnWebView(
    id: String,
    script: String,
  ) {
    uiThread.runOnUiThread {
      columnWebViews[id]?.evaluateJavascript(script, null)
    }
  }

  /** id のカラム WebView。無ければ null。 */
  fun columnWebView(id: String): WebView? = columnWebViews[id]

  /** アクティブなカラム WebView が戻れる履歴を持っていれば戻って true を返す。 */
  fun goBackIfPossible(): Boolean {
    val activeWv = activeColumnWebViewId?.let { columnWebViews[it] }
    if (activeWv != null && activeWv.canGoBack()) {
      activeWv.goBack()
      return true
    }
    return false
  }

  /**
   * 描画プロセスが落ちた WebView がカラムなら破棄して、作り直しの要求のタイミングを決めて true を返す。
   * カラムでなければ false。UI スレッドから呼ぶこと。
   */
  fun handleRendererGone(view: WebView): Boolean {
    val columnId = columnWebViews.entries.firstOrNull { it.value === view }?.key ?: return false
    destroyColumnWebView(columnId)
    columnRendererRecovery.onRendererGone(columnId)
    return true
  }

  /** 画面がバックグラウンドになった。以後に落ちたカラムの作り直しは前面に戻るまで保留する。 */
  fun onBackground() {
    columnRendererRecovery.onBackground()
  }

  /** 画面が前面に戻った。メイン画面の WebView の再開後に、背面で落ちたカラムの作り直しを要求する。 */
  fun onForeground() {
    columnRendererRecovery.onForeground()
  }

  /** 画面の破棄で閉じるカラムを取り出し、管理表を空にする（途中で例外が出ても表に残さないため、破棄の前に呼ぶ）。 */
  fun takeAllForTeardown(): List<Pair<String, WebView>> {
    val columns = columnWebViews.entries.map { it.key to it.value }
    columnWebViews.clear()
    activeColumnWebViewId = null
    return columns
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"

    // video_long_press_menu.ts が参照する window.__mcxVideoDownloadBridge と一致させること。
    private const val VIDEO_DOWNLOAD_BRIDGE_JS_NAME = "__mcxVideoDownloadBridge"

    // api_rate_limit_monitor.ts が参照する window.__mcxApiRateLimitBridge と一致させること。
    private const val API_RATE_LIMIT_BRIDGE_JS_NAME = "__mcxApiRateLimitBridge"

    // image_popup.ts / video_long_press_menu.ts が参照する window.__mcxMediaPopupBridge と一致させること。
    private const val MEDIA_POPUP_BRIDGE_JS_NAME = "__mcxMediaPopupBridge"
  }
}