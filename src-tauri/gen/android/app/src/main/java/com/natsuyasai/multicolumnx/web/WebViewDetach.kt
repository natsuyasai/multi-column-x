package com.natsuyasai.multicolumnx.web

import android.webkit.WebView
import android.widget.FrameLayout

/** WebView を [contentRoot] から外して破棄する。UI スレッドから呼ぶこと。 */
fun detachAndDestroy(
  contentRoot: FrameLayout,
  webView: WebView,
) {
  contentRoot.removeView(webView)
  webView.destroy()
}