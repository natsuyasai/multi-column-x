package com.natsuyasai.multicolumnx.popup

import android.annotation.SuppressLint
import android.util.Log
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.bridge.PopupSessionBridge
import com.natsuyasai.multicolumnx.bridge.exposeBridge
import com.natsuyasai.multicolumnx.bridge.shouldExposeBridge
import com.natsuyasai.multicolumnx.media.MediaLayerHost
import com.natsuyasai.multicolumnx.util.UiThread
import com.natsuyasai.multicolumnx.util.isComposePostUrl
import com.natsuyasai.multicolumnx.web.WebViewFactory
import com.natsuyasai.multicolumnx.web.detachAndDestroy

/**
 * ポップアップ WebView（全画面オーバーレイ）のスタックと、常駐コンポーズ WebView の退避・再表示を管理する。
 * JNI スレッドから呼ばれる入口は [UiThread] で UI スレッドへ同期する。管理表は UI スレッドからのみ操作する。
 *
 * @param contentRoot 画面全体（content）の FrameLayout。Activity の初期化後でないと取れないため、呼び出し時に取得する
 * @param isDestroyed 画面が破棄済みか
 * @param restoreOverlayOrder View の重なり順の不変条件を復元する（MainActivity が保持する）
 */
class PopupWebViewManager(
  private val webViewFactory: WebViewFactory,
  private val mediaLayerHost: MediaLayerHost,
  private val uiThread: UiThread,
  private val contentRoot: () -> FrameLayout,
  private val isDestroyed: () -> Boolean,
  private val restoreOverlayOrder: () -> Unit,
) {
  /** 画面の破棄で閉じるポップアップと退避中の常駐コンポーズ。 */
  class TeardownSnapshot(
    val popups: List<Pair<String, WebView>>,
    val stashedCompose: Pair<String, WebView>?,
  )

  // ポップアップ WebView スタック（表示順に積む）。UI スレッドからのみ操作する。
  private val popupWebViews = ArrayDeque<Pair<String, WebView>>()

  // 常駐コンポーズ WebView（閉じる操作で destroy せず退避し、次回表示で再利用する）。
  // UI スレッドからのみ操作する。
  private var persistentComposeWebView: Pair<String, WebView>? = null

  // ポップアップ WebView を全画面オーバーレイとして追加する。
  // カラム WebView の上に重なり、戻るボタンで閉じられる。
  // JNI スレッドから呼ばれるため runOnUiThread + CountDownLatch で UI 操作を同期する。
  // accountId が空でない場合はカラム WebView と同じプロファイルを使ってセッションを共有する。
  fun createPopupWebView(
    id: String,
    url: String,
    initScript: String,
    accountId: String,
  ) {
    // 破棄済みの画面には作らない（破棄する人がいない WebView になる）
    if (isDestroyed()) return
    uiThread.runOnUiThreadSync {
      if (isDestroyed()) return@runOnUiThreadSync
      val (webView, profileApplied) =
        webViewFactory.newConfiguredWebView(initScript, accountId, "popup $id").also { (wv, _) ->
          wv.webViewClient = webViewFactory.newLinkWebViewClient(url)
          wv.webChromeClient = webViewFactory.newLinkWebChromeClient()
          // ネイティブ WebView には Tauri IPC が無いため、popup_toolbar の
          // アカウント切替を Rust へ届けるブリッジを公開する（loadUrl 前に設定が必要）。
          // addJavascriptInterface はオリジン制約が無く任意のオリジンから呼べてしまうため、
          // オリジンを X 系ドメインに限定できる addWebMessageListener を使う。
          // 端末が非対応の場合は安全側に倒し、ブリッジ自体を公開しない。
          if (shouldExposeBridge(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))) {
            val popupBridge =
              PopupSessionBridge(
                id,
                accountId,
                { wv.url },
                { popupId, selectedAccountId, currentUrl ->
                  AppBridge.onPopupSwitchSession(popupId, selectedAccountId, currentUrl)
                },
                { popupAccountId, snapshot ->
                  AppBridge.onOfficialSettingsReport(popupAccountId, snapshot)
                },
                { popupId -> removePopupWebView(popupId) },
                { payloadJson -> AppBridge.onVideoDownloadRequest(payloadJson) },
              )
            exposeBridge(wv, POPUP_BRIDGE_JS_NAME) { popupBridge.handle(it) }
            // 投稿ウィンドウは拡大表示の対象外
            if (!id.startsWith(COMPOSE_LABEL_PREFIX)) mediaLayerHost.exposeMediaPreviewBridge(wv, id)
          } else {
            Log.w(TAG, "WEB_MESSAGE_LISTENER unsupported; popup native bridge disabled ($id)")
          }
        }
      val params =
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT,
        )
      contentRoot().addView(webView, params)
      // restoreOverlayOrder() は popupWebViews を走査して bringToFront するため、
      // この popup 自身をリストに積んでから呼ぶ必要がある（先に呼ぶとこの popup が対象から漏れ、
      // overlay の方が手前に来てしまい「popup > overlay」の不変条件が崩れる）。
      popupWebViews.addLast(Pair(id, webView))
      restoreOverlayOrder()
      attachPopupTouchListener(id, webView)
      webViewFactory.loadUrlForAccount(webView, url, accountId, profileApplied)
    }
  }

  // 指定 id のポップアップ WebView を削除する。JNI スレッドから呼ばれる。
  // スタックに無い場合、退避中の常駐コンポーズ（persistentComposeWebView）の id と
  // 一致すればそれを破棄する（アカウント切替の Replace で退避中の旧 compose を破棄するため）。
  fun removePopupWebView(id: String) {
    uiThread.runOnUiThreadSync(cancelOnTimeout = false) {
      val idx = popupWebViews.indexOfFirst { it.first == id }
      if (idx >= 0) {
        // 公式設定ポップアップの追跡と一致しない場合は handle_popup_closed 側で無視される
        // （アカウント切替時は破棄前に追跡ラベルが付け替え済みのため誤検知しない）。
        destroyPopupAndNotify(id, popupWebViews.removeAt(idx).second)
        return@runOnUiThreadSync
      }
      persistentComposeWebView?.takeIf { it.first == id }?.let { pair ->
        mediaLayerHost.forgetMediaSource(id)
        detachAndDestroy(contentRoot(), pair.second)
        persistentComposeWebView = null
      }
    }
  }

  // ポップアップ WebView を破棄せず非表示にして退避する（コンポーズ常駐用）。JNI スレッドから呼ばれる。
  fun hidePopupWebView(id: String) {
    uiThread.runOnUiThreadSync(cancelOnTimeout = false) { hidePopupWebViewInternal(id) }
  }

  // hidePopupWebView の内部実装。UI スレッドから直接呼ぶ場合（closeTopPopupWebView 経由）は
  // こちらを使い、runOnUiThreadSync の二重ラップを避ける。
  private fun hidePopupWebViewInternal(id: String) {
    val idx = popupWebViews.indexOfFirst { it.first == id }
    if (idx < 0) return
    val pair = popupWebViews.removeAt(idx)
    mediaLayerHost.forgetMediaSource(id)
    pair.second.onPause() // 非表示中の JS タイマー・API コールを抑制
    pair.second.visibility = View.GONE
    // 旧退避分が残っていれば destroy してから置き換える（リーク防止）
    persistentComposeWebView?.takeIf { it.first != pair.first }?.second?.let {
      detachAndDestroy(contentRoot(), it)
    }
    persistentComposeWebView = pair
  }

  // 最前面のポップアップ WebView を閉じる。UI スレッド（OnBackPressedCallback）から呼ばれる。
  // ポップアップがあれば閉じて true を返し、なければ false を返す。
  // 最上位が常駐コンポーズ（"compose-" プレフィックス）の場合は destroy せず非表示にして退避する。
  fun closeTopPopupWebView(): Boolean {
    if (popupWebViews.isEmpty()) return false
    val id = popupWebViews.last().first
    if (id.startsWith(COMPOSE_LABEL_PREFIX)) {
      hidePopupWebViewInternal(id)
      return true
    }
    // removePopupWebView と同じく handle_popup_closed 側で追跡対象外なら無視される。
    destroyPopupAndNotify(id, popupWebViews.removeLast().second)
    return true
  }

  // 管理表から外し済みのポップアップ WebView を画面から外して破棄し、Rust 側へ通知する。UI スレッドから呼ぶこと。
  // 通常ポップアップ（常駐コンポーズの退避ではない）の実破棄を Rust 側へ通知する。
  private fun destroyPopupAndNotify(
    id: String,
    webView: WebView,
  ) {
    mediaLayerHost.forgetMediaSource(id)
    detachAndDestroy(contentRoot(), webView)
    AppBridge.onPopupClosed(id)
  }

  // 退避中の常駐コンポーズ WebView を再表示する（すでに表示中なら最前面へ出す）。表示中 URL がコンポーズページ以外なら URL へ遷移する。
  // JNI スレッドから呼ばれる。対象が無ければ false を返し、呼び出し側（Rust）が新規作成にフォールバックする。
  fun reshowPopupWebView(
    id: String,
    url: String,
  ): Boolean {
    var shown = false
    if (isDestroyed()) return false
    uiThread.runOnUiThreadSync {
      if (isDestroyed()) return@runOnUiThreadSync
      val pair = persistentComposeWebView
      val target = reshowTarget(id, popupWebViews.map { it.first }, pair?.first)
      if (target == ReshowTarget.SHOWN) {
        // 続けて押されたときの 2 回目。書きかけを保つため、遷移も作り直しもせず最前面へ出すだけにする
        val index = popupWebViews.indexOfFirst { it.first == id }
        popupWebViews.addLast(popupWebViews.removeAt(index))
        restoreOverlayOrder()
        shown = true
      } else if (target == ReshowTarget.STASHED && pair != null) {
        persistentComposeWebView = null
        pair.second.onResume()
        pair.second.visibility = View.VISIBLE
        // 既にコンポーズページを表示中なら遷移せず再表示のみ（下書きもそのまま維持）
        if (!isComposePostUrl(pair.second.url)) {
          pair.second.loadUrl(url)
        }
        popupWebViews.addLast(pair)
        shown = true
      }
    }
    return shown
  }

  @SuppressLint("ClickableViewAccessibility")
  private fun attachPopupTouchListener(
    id: String,
    webView: WebView,
  ) {
    webView.setOnTouchListener { _, event -> mediaLayerHost.recordMediaGesture(id, event) }
  }

  /** id のポップアップ WebView。無ければ null。 */
  fun popupWebView(id: String): WebView? = popupWebViews.firstOrNull { it.first == id }?.second

  /** id が最前面のポップアップなら、その WebView。 */
  fun topPopupWebView(id: String): WebView? = popupWebViews.lastOrNull()?.takeIf { it.first == id }?.second

  /** ポップアップ群と退避中のコンポーズを最前面へ動かす（重なり順の復元の一部）。 */
  fun bringToFront() {
    popupWebViews.forEach { it.second.bringToFront() }
    persistentComposeWebView?.second?.bringToFront()
  }

  /**
   * 描画プロセスが落ちた WebView がポップアップ / 退避中の投稿画面なら閉じて true を返す
   * （次に開くと新規作成になる）。どちらでもなければ false。
   */
  fun handleRendererGone(view: WebView): Boolean {
    val popupId =
      popupWebViews.firstOrNull { it.second === view }?.first
        ?: persistentComposeWebView?.takeIf { it.second === view }?.first
    if (popupId == null) return false
    removePopupWebView(popupId)
    return true
  }

  /** 画面の破棄で閉じる対象を取り出し、管理表を空にする（途中で例外が出ても表に残さないため、破棄の前に呼ぶ）。 */
  fun takeAllForTeardown(): TeardownSnapshot {
    val popups = popupWebViews.toList()
    val stashedCompose = persistentComposeWebView
    popupWebViews.clear()
    persistentComposeWebView = null
    return TeardownSnapshot(popups, stashedCompose)
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"

    // popup_toolbar.ts が参照する window.__mcxPopupBridge と一致させること。
    private const val POPUP_BRIDGE_JS_NAME = "__mcxPopupBridge"

    // 常駐コンポーズ WebView のラベルプレフィックス。Rust 側 labels::COMPOSE_PREFIX と一致させること。
    private const val COMPOSE_LABEL_PREFIX = "compose-"
  }
}