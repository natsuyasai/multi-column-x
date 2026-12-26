package com.natsuyasai.multicolumnx.web

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.account.WebViewProfiles
import com.natsuyasai.multicolumnx.account.getCookieProfileName
import com.natsuyasai.multicolumnx.account.needsCookieFallback
import com.natsuyasai.multicolumnx.account.parseCookieString
import com.natsuyasai.multicolumnx.account.writeXCookies
import com.natsuyasai.multicolumnx.popup.PopupHelperSlot
import com.natsuyasai.multicolumnx.util.isOpenableExternally
import java.io.File

/**
 * newConfiguredWebView の結果。loadUrl 時の Cookie フォールバック要否判定に
 * プロファイル適用結果が必要なため、WebView と合わせて返す。
 */
data class ConfiguredWebView(
  val webView: WebView,
  val profileApplied: Boolean,
)

/**
 * カラム / ポップアップ WebView の共通の生成・URL のロード・Cookie の設定と、
 * それらに付ける WebViewClient / WebChromeClient の生成。
 *
 * @param context 画面（Activity）。WebView の生成とブラウザの起動に使う
 * @param isDestroyed 画面が破棄済みか
 * @param onRendererGone 描画プロセスが落ちた WebView の後始末（UI スレッドで呼ばれる）
 */
class WebViewFactory(
  private val context: Context,
  private val isDestroyed: () -> Boolean,
  private val fileChooser: FileChooserLauncher,
  private val onRendererGone: (WebView, Boolean) -> Unit,
) {
  // 新しいウィンドウ用の補助 WebView。UI スレッド専用。破棄は Handler で次の処理に回す
  // （画面に付いていない View の post は実行されないため、View の post は使わない）。
  val popupHelperSlot =
    PopupHelperSlot<WebView>(
      defer = { task -> Handler(Looper.getMainLooper()).post(task) },
      destroy = { it.destroy() },
    )

  // カラム/ポップアップ共通の WebView 初期化。
  // webViewClient / webChromeClient は呼び出し側で用途別に設定する。
  // Profile API 対応端末はプロファイルで分離し、非対応端末は loadUrlForAccount が
  // loadUrl 前に Cookie を設定してアカウントを確定する。
  fun newConfiguredWebView(
    initScript: String,
    accountId: String,
    contextName: String,
  ): ConfiguredWebView {
    val wv = WebView(context)
    // setProfile は「WebView 使用前」に呼ぶ制約があるため、settings 変更や
    // Cookie 操作より先に WebView 生成直後の最初の操作として適用する。
    val profileApplied =
      WebViewProfiles.isSupported &&
        accountId.isNotEmpty() &&
        WebViewProfiles.apply(wv, accountId, contextName, context.filesDir)
    wv.settings.javaScriptEnabled = true
    wv.settings.domStorageEnabled = true
    wv.settings.setSupportMultipleWindows(true)
    // 意図的に、期限切れのキャッシュも通信より優先して使う（再起動後の読み込みを速くするため）。
    // 詳細: docs/development/android-notes.md「カラムとポップアップのキャッシュ」
    wv.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
    if (!profileApplied) {
      // api.x.com は x.com とは別ホストのため、サードパーティ Cookie 送信を許可する。
      // デフォルト false のままだと account/settings.json 等の v1.1 REST API が 401 になる。
      // プロファイル適用時は WebViewProfiles.apply がプロファイルの CookieManager に設定済み。
      CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
    }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      // 意図的に全オリジン（"*"）で実行する。ポップアップは open_link_popup_window で任意の
      // http/https サイトを開き、その上にも popup_toolbar（閉じる・アカウント切替 UI）が
      // この init script で描画されるため、X 系オリジンに絞るとツールバーが消えて閉じられなくなる。
      // ネイティブブリッジは別途 addWebMessageListener で X 系オリジンに限定している（BridgeOrigins.kt）。
      // iframe でも動く API のため、トップフレーム以外では何もしないように包む。
      WebViewCompat.addDocumentStartJavaScript(wv, topFrameOnly(initScript), setOf("*"))
    }
    return ConfiguredWebView(wv, profileApplied)
  }

  /** カラム / ポップアップ共通の WebViewClient（[recoveryUrl] はログイン画面検知時の復帰先）。 */
  fun newLinkWebViewClient(recoveryUrl: String): ExternalLinkWebViewClient =
    ExternalLinkWebViewClient(recoveryUrl, ::openUrlInBrowser, onRendererGone)

  /** カラム / ポップアップ共通の WebChromeClient。 */
  fun newLinkWebChromeClient(): ExternalLinkWebChromeClient =
    ExternalLinkWebChromeClient(context, isDestroyed, popupHelperSlot, ::openUrlInBrowser, onRendererGone, fileChooser)

  // アカウントのセッションを確定してから URL をロードする。
  // Cookie フォールバックが必要な場合は removeAllCookies の完了コールバック →
  // setCookie → loadUrl の順序を保証し、Cookie 未設定のままロードが始まる競合を防ぐ。
  fun loadUrlForAccount(
    wv: WebView,
    url: String,
    accountId: String,
    profileApplied: Boolean,
  ) {
    if (needsCookieFallback(profileApplied, accountId)) {
      setCookieForAccount(accountId) { wv.loadUrl(url) }
    } else {
      wv.loadUrl(url)
    }
  }

  // 保存済みの Cookie をアカウントのデータディレクトリから読み込み CookieManager に設定する。
  // Profile API が使えない環境での複数アカウント切り替えに使う。
  // removeAllCookies は非同期のため、完了コールバック内で setCookie してから onComplete を
  // 呼ぶことで「古い Cookie の削除 → 新しい Cookie の設定 → 後続処理」の順序を保証する。
  fun setCookieForAccount(
    accountId: String,
    onComplete: () -> Unit = {},
  ) {
    val cookieFile = File(context.filesDir, "accounts/${getCookieProfileName(accountId)}/x_cookies.txt")
    if (!cookieFile.exists()) {
      Log.w(TAG, "setCookieForAccount: cookie file not found for $accountId")
      onComplete()
      return
    }

    val cookies = parseCookieString(cookieFile.readText())
    if (cookies.isEmpty()) {
      onComplete()
      return
    }

    val cookieManager = CookieManager.getInstance()
    cookieManager.removeAllCookies {
      writeXCookies(cookieManager, cookies)
      cookieManager.flush()
      Log.d(TAG, "setCookieForAccount: set cookies for $accountId")
      onComplete()
    }
  }

  // 指定 URL（許可したスキームのみ）をシステムデフォルトのブラウザなどで開く。
  private fun openUrlInBrowser(url: String) {
    // 新しいウィンドウのリンク（ExternalLinkWebChromeClient）からも呼ばれるため、ここでも確かめる
    if (!isOpenableExternally(url)) {
      Log.w(TAG, "openUrlInBrowser: ignored a url with a disallowed scheme")
      return
    }
    // 例外のメッセージには URL が含まれるため、種類だけを記録する
    try {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
      context.startActivity(intent)
    } catch (e: Exception) {
      Log.w(TAG, "openUrlInBrowser: failed: ${e.javaClass.simpleName}")
    }
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"
  }
}