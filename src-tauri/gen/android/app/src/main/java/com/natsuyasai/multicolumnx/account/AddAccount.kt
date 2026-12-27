package com.natsuyasai.multicolumnx.account

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.Profile
import com.natsuyasai.multicolumnx.MainActivity
import com.natsuyasai.multicolumnx.util.WebViewTeardown
import java.io.File
import java.util.UUID

class AddAccount : AppCompatActivity() {
  private val handler = Handler(Looper.getMainLooper())
  private var polling = false
  private var finished = false
  private var webViewRef: WebView? = null
  private var pollCount = 0
  private var accountId = "unknown"
  private var mode = "add"
  private var expectedUserId: String? = null
  private var startedAt = 0L
  private var reauthProfile: Profile? = null

  // 追加モードで、アカウント専用のプロファイルを WebView に適用できたか。
  // false のときは共有 CookieManager が使われる（Profile API 非対応端末など）。
  private var accountProfileApplied = false

  // ページ遷移中フラグ（shouldOverrideUrlLoading / onPageStarted で true、onPageFinished で false）
  private var isPageLoading = false

  // バック操作のデバウンス用。ナビゲーションが開始されたらキャンセルする。
  private var pendingClose: Runnable? = null

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    accountId = intent.getStringExtra("accountId") ?: "unknown"
    mode = intent.getStringExtra("mode") ?: "add"
    expectedUserId = intent.getStringExtra("expectedUserId")
    startedAt = intent.getLongExtra("startedAt", 0L)
    Log.d(TAG, "onCreate: accountId=$accountId mode=$mode dataDir=${dataDir.absolutePath}")

    val wv =
      WebView(this).apply {
        // アカウントごとに独立した WebView Profile を割り当て、セッションを分離する。
        // setProfile は「WebView 使用前」に呼ぶ制約があるため、settings 変更や
        // Cookie 操作より先に WebView 生成直後の最初の操作として適用する。
        // reauth モードでは対象アカウントのライブプロファイルを再利用せず、まっさらな
        // 一時プロファイルで新規ログインさせる（成功時に commitReauthCookies で転記）。
        val profileSet =
          if (WebViewProfiles.isSupported) {
            if (mode == "reauth") {
              val tempName = reauthTempProfileId(UUID.randomUUID().toString())
              reauthProfile = WebViewProfiles.applyNamed(this, tempName, "reauth")
              reauthProfile != null
            } else {
              WebViewProfiles.apply(this, accountId, "add-account", filesDir)
            }
          } else {
            false
          }
        accountProfileApplied = profileSet && mode != "reauth"
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        if (!profileSet) {
          // Profile API 非対応の場合は共有 CookieManager をクリアして新鮮なセッションで開始する。
          // プロファイル適用時は WebViewProfiles.apply がプロファイルの CookieManager に
          // サードパーティ Cookie 許可を設定済み。
          CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
          CookieManager.getInstance().removeAllCookies(null)
          CookieManager.getInstance().flush()
        }
        webViewClient =
          object : WebViewClient() {
            override fun onPageStarted(
              view: WebView,
              url: String,
              favicon: Bitmap?,
            ) {
              super.onPageStarted(view, url, favicon)
              isPageLoading = true
            }

            override fun onPageFinished(
              view: WebView,
              url: String,
            ) {
              super.onPageFinished(view, url)
              isPageLoading = false
            }

            // 描画プロセスが落ちたら true を返してアプリの異常終了を防ぎ、戻る操作のキャンセルと同じ扱いで終える。
            @RequiresApi(Build.VERSION_CODES.O)
            override fun onRenderProcessGone(
              view: WebView,
              detail: RenderProcessGoneDetail,
            ): Boolean {
              handleRenderProcessGone(view, detail.didCrash())
              return true
            }
          }

        loadUrl("https://x.com/login")
      }
    webViewRef = wv
    setContentView(wv)

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          // ページ遷移中は IME 降下など Android 14+ システム起因のバックイベントが
          // 誤発火することがあるため無視する
          if (isPageLoading) {
            Log.d(TAG, "onBackPressed: ignored during page load")
            return
          }
          val wv = webViewRef
          if (wv != null && wv.canGoBack()) {
            // ログイン途中ページ（パスワード入力など）の場合は WebView 内を戻る
            wv.goBack()
          } else {
            Log.d(TAG, "onBackPressed: cancel")
            cancelLogin()
          }
        }
      },
    )
  }

  // 描画プロセスの死亡の後始末。例外を外へ出すとアプリが落ちるため、すべて内側で処理する。
  private fun handleRenderProcessGone(
    view: WebView,
    didCrash: Boolean,
  ) {
    try {
      Log.e(TAG, "render process gone: didCrash=$didCrash")
      // 既に破棄済みの古い画面からの通知では、終了処理をしない
      if (view !== webViewRef) return
      webViewRef = null
      (view.parent as? ViewGroup)?.removeView(view)
      view.destroy()
      if (isDestroyed || isFinishing) return
      cancelLogin()
    } catch (e: Exception) {
      Log.e(TAG, "handleRenderProcessGone failed: $e")
    }
  }

  // この画面が閉じられたら、ログイン用の WebView を画面から外して破棄する
  // （描画プロセスの死亡処理と同じ参照を見るため、二重には破棄されない）。
  // 結果を書かないまま終了させられたときは、取り消しとして Rust の待機を解放する。
  override fun onDestroy() {
    try {
      abandonedLoginSentinel(mode, finished, isFinishing)?.let { cancelAbandonedLogin(it) }
      val wv = webViewRef
      webViewRef = null
      if (wv != null) {
        WebViewTeardown<WebView>(
          detach = { (it.parent as? ViewGroup)?.removeView(it) },
          destroy = { it.destroy() },
          onError = { e -> Log.e(TAG, "onDestroy: WebView の破棄に失敗: $e") },
        ).run(listOf(WebViewTeardown.Target(wv)))
      }
    } finally {
      super.onDestroy()
    }
  }

  // MainActivity は既に前面にあるため、通常の取り消しと違って起動しない。
  private fun cancelAbandonedLogin(sentinelName: String) {
    finished = true
    polling = false
    handler.removeCallbacksAndMessages(null)
    try {
      File(dataDir, sentinelName).writeText("")
      Log.d(TAG, "onDestroy: abandoned, wrote $sentinelName")
    } catch (e: Exception) {
      Log.e(TAG, "onDestroy: failed to write sentinel: $e")
    }
    reauthProfile?.let { WebViewProfiles.clearSession(it) }
  }

  override fun onResume() {
    super.onResume()
    Log.d(TAG, "onResume: finished=$finished")
    if (!finished) {
      polling = true
      pollCount = 0
      handler.removeCallbacksAndMessages(null)
      schedulePoll()
    }
  }

  override fun onPause() {
    super.onPause()
    Log.d(TAG, "onPause")
    polling = false
    handler.removeCallbacksAndMessages(null)
  }

  private fun cancelLogin() {
    if (mode == "reauth") {
      finishReauthWithSentinel("reauth_cancelled")
    } else {
      finishWithResult(success = false)
    }
  }

  private fun finishWithResult(success: Boolean) {
    if (finished) return
    finished = true
    polling = false
    handler.removeCallbacksAndMessages(null)

    // ログイン済みセッションの twid Cookie から X ユーザー ID を取得し、センチネルの本文で Rust へ渡す。
    val xUserId =
      if (success) {
        saveCookies()
        readXUserId()
      } else {
        null
      }

    val fileName = if (success) "add_account_login_complete" else "add_account_login_cancelled"
    // dataDir = /data/user/0/<package> — Rust の app_data_dir() と一致する
    val sentinelFile = File(dataDir, fileName)
    try {
      sentinelFile.writeText(addAccountSentinelBody(xUserId))
      Log.d(TAG, "finishWithResult: wrote sentinel ${sentinelFile.absolutePath}")
    } catch (e: Exception) {
      Log.e(TAG, "finishWithResult: failed to write sentinel: $e")
    }

    Log.d(TAG, "finishWithResult: starting MainActivity, success=$success")
    startActivity(Intent(this, MainActivity::class.java))
    finish()
  }

  // 再認証モードの完了処理。一時プロファイルの Cookie から X の識別子（xUserId）を取得し、
  // 既存アカウントと同一かどうかを検証したうえで結果別のセンチネルを書く。
  // - xUserId が取得できない場合は検証不能のため転記せず mismatch 扱い。
  // - expectedUserId が指定されていて xUserId と一致しない場合も転記せず mismatch 扱い。
  // - それ以外（一致、または expectedUserId 未指定＝初回）は対象プロファイルへ Cookie を転記して complete。
  private fun finishReauth() {
    if (finished) return

    val cm = reauthProfile?.cookieManager ?: CookieManager.getInstance()
    val cookieString = cm.getCookie("https://x.com") ?: ""
    val xUserId = twidUserIdFromCookieString(cookieString)

    when (reauthSentinelName(xUserId, expectedUserId)) {
      "reauth_complete" -> {
        Log.d(TAG, "finishReauth: xUserId=$xUserId matches (or no expectedUserId), committing cookies")
        commitReauthCookies(readXCookies(cm), cookieString)
        finishReauthWithSentinel("reauth_complete", xUserId ?: "")
      }
      else -> {
        Log.w(TAG, "finishReauth: mismatch (expected=$expectedUserId, actual=$xUserId)")
        finishReauthWithSentinel("reauth_mismatch")
      }
    }
  }

  // 一時プロファイルから読んだ Cookie を対象アカウントのライブプロファイルへ転記する。
  // 併せて非対応端末フォールバック用のスナップショット（x_cookies.txt）も更新する。
  private fun commitReauthCookies(
    cookies: List<String>,
    cookieString: String,
  ) {
    if (cookies.isEmpty() || cookieString.isEmpty()) return
    try {
      val targetName = getCookieProfileName(accountId)
      keepProfile(targetName)
      val cm =
        if (WebViewProfiles.isSupported) {
          WebViewProfiles.getProfileByName(targetName)?.cookieManager
            ?: CookieManager.getInstance()
        } else {
          CookieManager.getInstance()
        }
      // 古い Cookie をクリアしてから新しい Cookie を注入する（removeAllCookies は非同期のため
      // 完了コールバック内で設定する）。
      cm.removeAllCookies {
        writeXCookies(cm, cookies)
        cm.flush()
      }
    } catch (e: Exception) {
      Log.w(TAG, "commitReauthCookies: failed to transfer cookies: ${e.message}")
    }

    // 非対応端末フォールバック用スナップショット（accounts/account-{accountId}/x_cookies.txt）も更新する。
    try {
      val accountDataDir = File(filesDir, "accounts/account-$accountId")
      if (!accountDataDir.exists()) accountDataDir.mkdirs()
      File(accountDataDir, "x_cookies.txt").writeText(cookieString)
    } catch (e: Exception) {
      Log.w(TAG, "commitReauthCookies: failed to write snapshot: ${e.message}")
    }
  }

  // 削除したつもりのアカウントが登録に戻っていた場合に、新しいログインを次の起動で消さない。
  // 外せなくても、起動時に登録を確かめて守られるため、Cookie の転記は続ける。
  private fun keepProfile(profileName: String) {
    try {
      PendingProfileDeletions(filesDir).remove(profileName)
    } catch (e: Exception) {
      Log.w(TAG, "keepProfile: failed to cancel the deletion: ${e.message}")
    }
  }

  // 再認証結果のセンチネルファイルを書き、MainActivity へ戻る共通処理。
  // finishWithResult と同様の finished ガード・後処理を行う。
  private fun finishReauthWithSentinel(
    fileName: String,
    body: String = "",
  ) {
    if (finished) return
    finished = true
    polling = false
    handler.removeCallbacksAndMessages(null)

    val sentinelFile = File(dataDir, fileName)
    try {
      sentinelFile.writeText(body)
      Log.d(TAG, "finishReauthWithSentinel: wrote sentinel ${sentinelFile.absolutePath}")
    } catch (e: Exception) {
      Log.e(TAG, "finishReauthWithSentinel: failed to write sentinel: $e")
    }

    // 一時プロファイルは使用中のため、ここでは削除できない。ログイン状態だけを消し、次回起動時に削除する
    reauthProfile?.let { WebViewProfiles.clearSession(it) }

    Log.d(TAG, "finishReauthWithSentinel: starting MainActivity, fileName=$fileName")
    startActivity(Intent(this, MainActivity::class.java))
    finish()
  }

  // 追加したアカウントのプロファイルの CookieManager（プロファイル未適用なら共有 CookieManager）から
  // twid Cookie を読み、X ユーザー ID を返す。取得できなければ null。
  private fun readXUserId(): String? {
    // プロファイル適用済みなら、そのプロファイルの CookieManager だけを見る（見つからなければ取得しない）。
    // 共有 CookieManager は、プロファイルを使っていない（非対応端末など）場合に限り読む。
    // 適用済みなのに共有側を読むと、他セッションの twid を誤って保存しうるため。
    val cm =
      if (accountProfileApplied) {
        WebViewProfiles.getProfileByName(getCookieProfileName(accountId))?.cookieManager
      } else {
        CookieManager.getInstance()
      }
    return cm?.let { twidUserIdFromCookieString(it.getCookie("https://x.com") ?: "") }
  }

  // ログイン成功後の x.com Cookie をアカウントのデータディレクトリに保存する。
  // MainActivity.setCookieForAccount でカラム表示時に復元する。
  private fun saveCookies() {
    val cookieString = CookieManager.getInstance().getCookie("https://x.com") ?: return
    if (cookieString.isEmpty()) return

    val accountDataDir = File(filesDir, "accounts/account-$accountId")
    if (!accountDataDir.exists()) accountDataDir.mkdirs()

    val cookieFile = File(accountDataDir, "x_cookies.txt")
    try {
      cookieFile.writeText(cookieString)
      Log.d(TAG, "saveCookies: saved ${cookieString.length} chars for account $accountId")
    } catch (e: Exception) {
      Log.e(TAG, "saveCookies: failed: $e")
    }
  }

  private fun schedulePoll() {
    handler.postDelayed({
      if (!polling) return@postDelayed
      pollCount++

      if (isLoginExpired(startedAt, SystemClock.elapsedRealtime())) {
        Log.w(TAG, "schedulePoll: login timed out")
        cancelLogin()
        return@postDelayed
      }

      val wv =
        webViewRef ?: run {
          if (pollCount % 10 == 0) Log.d(TAG, "schedulePoll #$pollCount: webViewRef null")
          schedulePoll()
          return@postDelayed
        }

      wv.evaluateJavascript("(function(){return location.pathname;})()") { result ->
        if (!polling) return@evaluateJavascript
        val path = result?.removeSurrounding("\"")
        if (pollCount % 10 == 0) {
          Log.d(TAG, "schedulePoll #$pollCount: path=$path")
        }
        if (path == "/home") {
          Log.d(TAG, "schedulePoll: /home detected! finishing with success")
          handler.post {
            if (mode == "reauth") {
              finishReauth()
            } else {
              finishWithResult(success = true)
            }
          }
        } else {
          schedulePoll()
        }
      }
    }, 500)
  }

  companion object {
    private const val TAG = "AddAccount"
  }
}