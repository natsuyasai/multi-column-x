package com.natsuyasai.multicolumnx.media

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.bridge.BRIDGE_ALLOWED_ORIGIN_RULES
import com.natsuyasai.multicolumnx.bridge.MediaPreviewBridge
import com.natsuyasai.multicolumnx.bridge.acceptBridgeMessage
import com.natsuyasai.multicolumnx.bridge.readMediaPreviewMessage
import com.natsuyasai.multicolumnx.util.UiThread

/**
 * 拡大表示と長押しメニューの重ね表示（[MediaLayer]）と、その要求元の WebView に関する状態
 * （指の記録・複数カラム表示フラグ）を保持する。UI スレッドからのみ操作する。
 *
 * @param sources 要求元（カラム・ポップアップ）の WebView の引き先
 * @param isDestroyed 画面が破棄済みか
 * @param isInForeground 画面が前面か
 * @param restoreOverlayOrder View の重なり順の不変条件を復元する（MainActivity が保持する）
 */
class MediaLayerHost(
  private val context: Context,
  contentRoot: () -> FrameLayout,
  private val sources: MediaSourceLookup,
  private val isDestroyed: () -> Boolean,
  private val isInForeground: () -> Boolean,
  private val uiThread: UiThread,
  restoreOverlayOrder: () -> Unit,
) {
  // 拡大表示の要求が長押し中の指から来たかを確かめる指の記録。UI スレッドからのみアクセスする。
  // slop は Activity の初期化後でないと取れないため、初めて使うときに作る。
  private val mediaGestureGate by lazy { MediaGestureGate(ViewConfiguration.get(context).scaledTouchSlop.toFloat()) }

  // 拡大表示と長押しメニューの重ね表示。UI スレッドからのみアクセスする。
  private val mediaLayerHolder = lazy { MediaLayer(context, contentRoot, ::evalInSourceWebView, restoreOverlayOrder) }
  private val mediaLayer by mediaLayerHolder

  // 重ね表示を出すときに操作を取り消した WebView。指が離れるまで、残りの操作を渡さない。
  private val cancelledGestures = HashSet<String>()

  // 複数カラム表示フラグ（メディアのポップアップ表示の有効条件）の唯一の保持者。
  // 値の更新・カラムの登録解除はすべて UI スレッドで行い、作成と更新の競合を避ける。
  private val mediaPopupFlagSync =
    MediaPopupFlagSync<ScriptHandler>(
      installOnLoad = { id, script ->
        sources
          .columnWebView(id)
          ?.takeIf { WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) }
          ?.let { WebViewCompat.addDocumentStartJavaScript(it, script, setOf("*")) }
      },
      removeOnLoad = { it.remove() },
      evaluateNow = { id, script -> sources.columnWebView(id)?.evaluateJavascript(script, null) },
    )

  // 拡大表示の要求を受けるブリッジ。送信元は JS の申告でなく、閉包に持つ id を使う。
  // WEB_MESSAGE_LISTENER の対応は呼び出し側（shouldExposeBridge）が確認する。
  @SuppressLint("RequiresFeature")
  fun exposeMediaPreviewBridge(
    webView: WebView,
    id: String,
  ) {
    val bridge =
      MediaPreviewBridge(id, mediaGestureGate, onRequest = { source, payload ->
        AppBridge.onMediaPreviewRequest(source, payload)
      })
    WebViewCompat.addWebMessageListener(
      webView,
      MEDIA_PREVIEW_BRIDGE_JS_NAME,
      BRIDGE_ALLOWED_ORIGIN_RULES,
    ) { _, message, sourceOrigin, isMainFrame, _ ->
      if (!acceptBridgeMessage(isMainFrame, sourceOrigin.toString())) return@addWebMessageListener
      // 長さの確認と解析は readMediaPreviewMessage が行う（文字列以外のメッセージも例外にしない）
      val parsed = readMediaPreviewMessage { message.data } ?: return@addWebMessageListener
      bridge.handle(parsed)
    }
  }

  // 指の操作を記録する。重ね表示を出すときに取り消した操作の残りは、true を返して WebView へ渡さない
  // （渡すと下の画面がスクロールする）。それ以外は必ず false。
  fun recordMediaGesture(
    id: String,
    event: MotionEvent,
  ): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        cancelledGestures.remove(id)
        mediaGestureGate.onDown(id, event.eventTime, event.rawX, event.rawY)
      }
      MotionEvent.ACTION_POINTER_DOWN -> mediaGestureGate.onPointerDown(id)
      MotionEvent.ACTION_MOVE -> mediaGestureGate.onMove(id, event.rawX, event.rawY)
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> mediaGestureGate.onUp(id, event.eventTime)
    }
    return event.actionMasked != MotionEvent.ACTION_DOWN && id in cancelledGestures
  }

  // 重ね表示を出した長押しの操作を WebView から取り消す（ページには touchcancel が届く）。
  private fun cancelSourceGesture(
    id: String,
    webView: WebView,
  ) {
    if (!mediaGestureGate.isPressing(id)) return
    val now = SystemClock.uptimeMillis()
    val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
    webView.onTouchEvent(cancel)
    cancel.recycle()
    cancelledGestures.add(id)
  }

  // 拡大表示の要求元になれる WebView。表示中のカラムか、最前面のポップアップ。
  private fun visibleSourceWebView(id: String): WebView? =
    sources.columnWebView(id)?.takeIf { it.visibility == View.VISIBLE } ?: sources.topPopupWebView(id)

  // 要求元のカラムかポップアップの WebView で JavaScript を評価する。UI スレッドから呼ぶ。
  private fun evalInSourceWebView(
    id: String,
    script: String,
  ) {
    val webView = sources.columnWebView(id) ?: sources.popupWebView(id)
    webView?.evaluateJavascript(script, null)
  }

  // 要求元の WebView が無くなる、または隠れるときの拡大表示の後始末。
  fun forgetMediaSource(id: String) {
    mediaLayer.controller.sourceRemoved(id)
    forgetMediaGesture(id)
  }

  fun forgetMediaGesture(id: String) {
    mediaGestureGate.forget(id)
    cancelledGestures.remove(id)
  }

  // 隠すカラムが要求元なら、WebView を止める前に重ね表示を閉じて知らせる。
  fun sourceHidden(id: String) {
    mediaLayer.controller.sourceHidden(id)
  }

  // Rust が検証と文言を済ませた内容で重ね表示を出す。JNI スレッドから呼ばれる。
  fun showMediaLayer(
    sourceId: String,
    specJson: String,
  ) {
    uiThread.runOnUiThread {
      if (isDestroyed()) return@runOnUiThread
      val spec = parseMediaLayerSpec(specJson) ?: return@runOnUiThread
      val source = visibleSourceWebView(sourceId) ?: return@runOnUiThread
      if (!isInForeground()) return@runOnUiThread
      // 受け付けた長押しの押下がそのまま続いていて、受け付けから間もない場合だけ出す
      if (!mediaGestureGate.confirmShow(sourceId, spec.requestId, SystemClock.uptimeMillis())) {
        return@runOnUiThread
      }
      val anchor = mediaGestureGate.anchor(sourceId)
      if (mediaLayer.show(sourceId, spec, mediaPopupFlagSync.active, anchor)) {
        cancelSourceGesture(sourceId, source)
      }
    }
  }

  // 実効表示列数が 2 以上か（メディアのポップアップ表示の有効条件）をカラムへ配布する。
  // React → Tauri コマンド → Rust JNI から呼ばれる。
  fun setMediaPopupActive(active: Boolean) {
    uiThread.runOnUiThread { mediaPopupFlagSync.setActive(active) }
  }

  // 最初の文書ロードに現在の複数カラム表示フラグを載せる（loadUrl より前に登録する）。
  fun registerColumn(id: String) {
    mediaPopupFlagSync.registerColumn(id)
  }

  fun unregisterColumn(id: String) {
    mediaPopupFlagSync.unregisterColumn(id)
  }

  // paused 中に評価されなかった可能性に備えて、表示時に現在値を再適用する。
  fun reapplyColumn(id: String) {
    mediaPopupFlagSync.reapply(id)
  }

  /** 拡大表示か長押しメニューが出ていれば閉じて true を返す。 */
  fun handleBack(): Boolean = mediaLayer.controller.handleBack()

  /** バックグラウンドになったとき。拡大表示を閉じて音を止める。 */
  fun background() {
    mediaLayer.controller.background()
  }

  /** 前面に戻ったとき。 */
  fun foreground() {
    mediaLayer.controller.foreground()
  }

  /** 回転や画面の大きさの変化。拡大表示を閉じる。 */
  fun configurationChanged(newConfig: Configuration) {
    mediaLayer.configurationChanged(newConfig)
  }

  /** 重ね表示を最前面へ動かす（重なり順の復元の一部）。 */
  fun bringToFront() {
    mediaLayer.bringToFront()
  }

  /** 作っていなければ作らずに、重ね表示と画像の読み込みのスレッドを止める。 */
  fun destroyIfCreated() {
    if (mediaLayerHolder.isInitialized()) mediaLayer.destroy()
  }

  private companion object {
    // media_preview_touch.ts が参照する window.__mcxMediaPreviewBridge と一致させること。
    private const val MEDIA_PREVIEW_BRIDGE_JS_NAME = "__mcxMediaPreviewBridge"
  }
}