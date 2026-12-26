package com.natsuyasai.multicolumnx.web

import android.os.Build
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.annotation.RequiresApi

/**
 * カラム / ポップアップ WebView 共通の WebViewClient。
 * x.com 内のナビゲーションはそのまま WebView に委ね、外部 URL はシステムブラウザへ転送する
 * （X 以外のサイトを開く WebView では、外部 URL も中で遷移させる）。
 * Profile API のプロファイル読み込みや Cookie 設定のタイミングにより Cookie が一時的に
 * 利用できずログイン画面が表示される場合がある。検知したら遅延後に元 URL へリカバリする（1回限り）。
 *
 * @param openUrlInBrowser 外部 URL をシステムブラウザで開く
 * @param onRendererGone 描画プロセスが落ちた WebView の後始末（UI スレッドで呼ばれる）
 */
class ExternalLinkWebViewClient(
  private val recoveryUrl: String,
  private val openUrlInBrowser: (String) -> Unit,
  private val onRendererGone: (WebView, Boolean) -> Unit,
) : WebViewClient() {
  // 最初に開く URL が X 以外なら、X 用のリンクの振り分けをせず、普通のブラウザのように中で遷移させる
  private val isExternalSite = isExternalSite(recoveryUrl)
  private var loginRetried = false

  // ログイン復帰の遅延リロード。描画プロセスの死亡後に破棄済みの WebView へ届かないよう保持する。
  private var loginRecovery: Runnable? = null

  override fun shouldOverrideUrlLoading(
    view: WebView,
    request: WebResourceRequest,
  ): Boolean {
    val url = request.url.toString()
    return when (decideLinkNavigation(url, request.isForMainFrame, isExternalSite)) {
      LinkNavigation.STAY -> false
      LinkNavigation.OPEN_BROWSER -> {
        openUrlInBrowser(url)
        true
      }
      LinkNavigation.BLOCK -> {
        Log.w(TAG, "shouldOverrideUrlLoading: blocked a navigation with a disallowed scheme")
        true
      }
    }
  }

  override fun onPageFinished(
    view: WebView,
    url: String,
  ) {
    super.onPageFinished(view, url)
    recoverIfLoggedOut(view, url)
  }

  // X は未ログインと分かると、ページを読み込まずに（history の置き換えで）ログイン画面へ移る。
  // このとき onPageFinished は呼ばれない。
  override fun doUpdateVisitedHistory(
    view: WebView,
    url: String,
    isReload: Boolean,
  ) {
    super.doUpdateVisitedHistory(view, url, isReload)
    recoverIfLoggedOut(view, url)
  }

  private fun recoverIfLoggedOut(
    view: WebView,
    url: String,
  ) {
    if (loginRetried || !shouldRecoverAtStart(url, recoveryUrl, view.canGoBack())) return
    loginRetried = true
    val recovery =
      Runnable {
        // 待つ間に X が自分でログイン後の画面へ移っていれば、読み直さない
        if (shouldRecoverAtStart(view.url.orEmpty(), recoveryUrl, view.canGoBack())) {
          Log.w(TAG, "ExternalLinkWebViewClient: login page detected, recovering to $recoveryUrl")
          view.loadUrl(recoveryUrl)
        } else {
          loginRetried = false
        }
      }
    loginRecovery = recovery
    view.postDelayed(recovery, LOGIN_RECOVERY_DELAY_MS)
  }

  // 描画プロセスが落ちたら true を返してアプリの異常終了を防ぐ（false だとアプリごと終了する）。
  // 戻り値を didCrash で分けないこと。
  @RequiresApi(Build.VERSION_CODES.O)
  override fun onRenderProcessGone(
    view: WebView,
    detail: RenderProcessGoneDetail,
  ): Boolean {
    try {
      loginRecovery?.let { view.removeCallbacks(it) }
    } catch (e: Exception) {
      Log.e(TAG, "onRenderProcessGone: removeCallbacks failed: $e")
    }
    onRendererGone(view, detail.didCrash())
    return true
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"

    // ログイン画面検知からリカバリ用リロードまでの遅延。
    // プロファイル/Cookie の反映完了を待つための経験的な値。
    private const val LOGIN_RECOVERY_DELAY_MS = 1500L
  }
}