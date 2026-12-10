package com.natsuyasai.multicolumnx.bridge

import android.annotation.SuppressLint
import android.webkit.WebView
import androidx.webkit.WebViewCompat

// X 系オリジンのメインフレームからの postMessage だけを BridgeMessage にして onMessage へ渡すブリッジを公開する。
// allowedOriginRules は WebView 内部のフィルタだが、念のためコールバック内でも二重チェックする
// （iframe からの連携も受け付けない）。WEB_MESSAGE_LISTENER の対応は呼び出し側（shouldExposeBridge）が確認する。
@SuppressLint("RequiresFeature")
fun exposeBridge(
  webView: WebView,
  jsName: String,
  onMessage: (BridgeMessage) -> Unit,
) {
  WebViewCompat.addWebMessageListener(
    webView,
    jsName,
    BRIDGE_ALLOWED_ORIGIN_RULES,
  ) { _, message, sourceOrigin, isMainFrame, _ ->
    if (!acceptBridgeMessage(isMainFrame, sourceOrigin.toString())) return@addWebMessageListener
    val data = message.data ?: return@addWebMessageListener
    val parsed = parseBridgeMessage(data) ?: return@addWebMessageListener
    onMessage(parsed)
  }
}