package com.natsuyasai.multicolumnx.web

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Message
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.annotation.RequiresApi
import com.natsuyasai.multicolumnx.popup.PopupHelperSlot
import com.natsuyasai.multicolumnx.util.isInternalUrl

/**
 * target="_blank" / window.open() によるリンク遷移を処理する WebChromeClient。
 * ユーザー操作起因の場合のみ対応し、x.com リンクは元 WebView 内でナビゲート、
 * 外部リンクはシステムブラウザへ転送する。ファイル選択は [fileChooser] へ渡す。
 *
 * @param isDestroyed 画面が破棄済みか
 * @param popupHelperSlot 新しいウィンドウ用の補助 WebView を覚えて破棄する仕組み
 * @param openUrlInBrowser 外部 URL をシステムブラウザで開く
 * @param onRendererGone 描画プロセスが落ちた WebView の後始末（UI スレッドで呼ばれる）
 */
class ExternalLinkWebChromeClient(
  private val context: Context,
  private val isDestroyed: () -> Boolean,
  private val popupHelperSlot: PopupHelperSlot<WebView>,
  private val openUrlInBrowser: (String) -> Unit,
  private val onRendererGone: (WebView, Boolean) -> Unit,
  private val fileChooser: FileChooserLauncher,
) : WebChromeClient() {
  override fun onCreateWindow(
    view: WebView,
    isDialog: Boolean,
    isUserGesture: Boolean,
    resultMsg: Message,
  ): Boolean {
    if (!isUserGesture) return false
    // 破棄済みの画面では補助 WebView を作らない（破棄する人がいなくなる）
    if (isDestroyed()) return false
    // ヘルパー WebView を使って新しいウィンドウのリクエスト URL を取得する。
    val helper = WebView(context)
    // 前の補助 WebView が残っていれば破棄する（行き先が届かなかった場合に備える）
    popupHelperSlot.replace(helper)
    helper.webViewClient =
      object : WebViewClient() {
        override fun shouldOverrideUrlLoading(
          helperView: WebView,
          request: WebResourceRequest,
        ): Boolean {
          val url = request.url.toString()
          if (isInternalUrl(url)) {
            // x.com リンク: 元の WebView でそのまま遷移する
            view.loadUrl(url)
          } else {
            openUrlInBrowser(url)
          }
          // 行き先を受け取ったので破棄する（UI スレッドの次の処理で）
          popupHelperSlot.finish(helperView)
          return true
        }

        // 補助 WebView の描画プロセスが落ちたら true を返してアプリの異常終了を防ぐ。
        @RequiresApi(Build.VERSION_CODES.O)
        override fun onRenderProcessGone(
          helperView: WebView,
          detail: RenderProcessGoneDetail,
        ): Boolean {
          onRendererGone(helperView, detail.didCrash())
          return true
        }
      }
    val transport = resultMsg.obj as WebView.WebViewTransport
    transport.webView = helper
    resultMsg.sendToTarget()
    return true
  }

  override fun onShowFileChooser(
    webView: WebView,
    filePathCallback: ValueCallback<Array<Uri?>?>,
    fileChooserParams: FileChooserParams,
  ): Boolean = fileChooser.showFileChooser(filePathCallback, fileChooserParams)
}