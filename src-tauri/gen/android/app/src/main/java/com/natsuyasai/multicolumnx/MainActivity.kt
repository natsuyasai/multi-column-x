package com.natsuyasai.multicolumnx

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.account.AccountSessionRemover
import com.natsuyasai.multicolumnx.account.AddAccount
import com.natsuyasai.multicolumnx.account.PendingProfileDeletions
import com.natsuyasai.multicolumnx.account.StoredAccounts
import com.natsuyasai.multicolumnx.account.WebViewProfiles
import com.natsuyasai.multicolumnx.account.XUserIdDetector
import com.natsuyasai.multicolumnx.account.getCookieProfileName
import com.natsuyasai.multicolumnx.backup.BackupLaunchers
import com.natsuyasai.multicolumnx.column.ColumnWebViewManager
import com.natsuyasai.multicolumnx.media.MediaLayerHost
import com.natsuyasai.multicolumnx.media.MediaSourceLookup
import com.natsuyasai.multicolumnx.popup.PopupWebViewManager
import com.natsuyasai.multicolumnx.swipe.SwipeBarController
import com.natsuyasai.multicolumnx.update.ApkInstaller
import com.natsuyasai.multicolumnx.util.ActivityUiThread
import com.natsuyasai.multicolumnx.util.WebViewTeardown
import com.natsuyasai.multicolumnx.util.cssPxScale
import com.natsuyasai.multicolumnx.util.dpToPx
import com.natsuyasai.multicolumnx.videodownload.VideoDownloadController
import com.natsuyasai.multicolumnx.web.FileChooserLauncher
import com.natsuyasai.multicolumnx.web.WebViewFactory

class MainActivity : TauriActivity() {
  private val contentRoot: FrameLayout
    get() = window.decorView.findViewById(android.R.id.content)

  // メイン UI の描画プロセスが落ちたとき、画面の作り直し・前面に戻るまでの保留・案内の表示を決める。
  // 落ちた時刻の履歴は画面の作り直しをまたいで残す（プロセス内）。UI スレッドからのみ操作する。
  private val mainRendererRecovery =
    MainRendererRecovery({ SystemClock.elapsedRealtime() }, MainRendererGoneHistory.times)

  private var isInForeground = false

  private val uiThread = ActivityUiThread(this)

  // 拡大表示の要求元（カラム・ポップアップ）の WebView を引く。
  private val mediaSources: MediaSourceLookup =
    object : MediaSourceLookup {
      override fun columnWebView(id: String): WebView? = columnWebViewManager.columnWebView(id)

      override fun popupWebView(id: String): WebView? = popupWebViewManager.popupWebView(id)

      override fun topPopupWebView(id: String): WebView? = popupWebViewManager.topPopupWebView(id)
    }

  private val mediaLayerHost: MediaLayerHost =
    MediaLayerHost(
      context = this,
      contentRoot = { contentRoot },
      sources = mediaSources,
      isDestroyed = { isDestroyed },
      isInForeground = { isInForeground },
      uiThread = uiThread,
      restoreOverlayOrder = { restoreOverlayOrder() },
    )

  private val apkInstaller = ApkInstaller(this, uiThread, isInForeground = { isInForeground })

  private val swipeBarController =
    SwipeBarController(
      context = this,
      contentRoot = { contentRoot },
      isDestroyed = { isDestroyed },
      uiThread = uiThread,
      restoreOverlayOrder = { restoreOverlayOrder() },
      cssScale = { mainCssScale() },
    )

  private val videoDownloadController =
    VideoDownloadController(
      context = this,
      caller = this,
      uiThread = uiThread,
      isAlive = { !isDestroyed && !isFinishing },
    )

  private val fileChooserLauncher = FileChooserLauncher(this)

  private val webViewFactory =
    WebViewFactory(
      context = this,
      isDestroyed = { isDestroyed },
      fileChooser = fileChooserLauncher,
      onRendererGone = { view, didCrash -> handleRendererGone(view, didCrash) },
    )

  private val backupLaunchers =
    BackupLaunchers(
      caller = this,
      context = this,
      isAlive = { !isDestroyed && !isFinishing },
      uiThread = uiThread,
    )

  private val xUserIdDetector = XUserIdDetector(uiThread)

  private val accountSessionRemover =
    AccountSessionRemover(
      filesDir = { filesDir },
      profilesSupported = { WebViewProfiles.isSupported },
      deleteOrClear = { name ->
        uiThread.runOnUiThread { WebViewProfiles.deleteOrClearSession(name, PendingProfileDeletions(filesDir)) }
      },
    )

  private val columnWebViewManager: ColumnWebViewManager =
    ColumnWebViewManager(
      webViewFactory = webViewFactory,
      mediaLayerHost = mediaLayerHost,
      uiThread = uiThread,
      contentRoot = { contentRoot },
      windowWidth = { window.decorView.width },
      isDestroyed = { isDestroyed },
      restoreOverlayOrder = { restoreOverlayOrder() },
      cssScale = { mainCssScale() },
    )

  private val popupWebViewManager: PopupWebViewManager =
    PopupWebViewManager(
      webViewFactory = webViewFactory,
      mediaLayerHost = mediaLayerHost,
      uiThread = uiThread,
      contentRoot = { contentRoot },
      isDestroyed = { isDestroyed },
      restoreOverlayOrder = { restoreOverlayOrder() },
    )

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // 読み込んだプロファイルは削除できないため、カラムを作る前に行う（カラムはメイン UI の読み込み後に作られる）
    WebViewProfiles.deleteReauthTemps()
    // initContext で、Rust が登録の無いアカウントの片付けを始める。その前に、端末に残っているものを控える
    StoredAccounts.capture(WebViewProfiles.allNames(), filesDir)
    AppBridge.initContext(this)

    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { v, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())

      // decorView に padding を設定し、メイン WebView をシステムバー領域から除外する
      // （Android 15+ のエッジツーエッジ強制への対応）
      v.setPadding(
        systemBars.left,
        systemBars.top,
        systemBars.right,
        maxOf(systemBars.bottom, ime.bottom),
      )

      insets
    }
    ViewCompat.requestApplyInsets(window.decorView)

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          // 0. メイン UI の描画プロセスが落ちて案内を出しているときは、アプリを終了する
          //    （メイン UI が無いと、以降の処理はアプリを背面に回すだけになるため先に判定する）
          if (mainRendererRecovery.backAction()) {
            finishAndRemoveTask()
            return
          }
          // 1. 拡大表示か長押しメニューが出ていれば閉じる
          if (mediaLayerHost.handleBack()) return
          // 2. ポップアップが開いていれば最前面を閉じる
          if (popupWebViewManager.closeTopPopupWebView()) return
          // 3. メイン画面（アプリ設定の詳細画面など）が戻る操作を処理するか問い合わせる
          val main = mainWebView
          if (main == null) {
            handleNativeBack()
            return
          }
          main.evaluateJavascript(MAIN_PAGE_BACK_SCRIPT) { result ->
            if (!isBackConsumedByMainPage(result)) handleNativeBack()
          }
        }
      },
    )
  }

  // バックグラウンドになったら拡大表示を閉じて音を止める。ページへの通知は戻ってから送る。
  override fun onPause() {
    columnWebViewManager.onBackground()
    isInForeground = false
    mediaLayerHost.background()
    // メイン UI は背面でも visibilitychange が来ないため、自動更新の見送り用に背面を直接伝える
    mainWebView?.evaluateJavascript(mainPageForegroundScript(false), null)
    super.onPause()
  }

  // この画面が持つ WebView をすべて画面から外して破棄する（構成の変更による作り直しでも、
  // アプリの終了でも同じ）。wry は WebView の destroy() を呼ばないため、ここで破棄しないと残り続ける。
  // 破棄は同期的に行う（post すると破棄済みの画面に対する処理になる）。
  // 先に表を空にしてから破棄する（途中で例外が出ても表に残さず、破棄済みの画面への要求にも使わせない）。
  override fun onDestroy() {
    try {
      // 通知の許可や保存先の選択を待っている動画ダウンロードを中断し、Rust の待機を解放する
      safelyForTeardown { videoDownloadController.onDestroy() }
      teardownWebViews()
    } catch (e: Exception) {
      Log.e(TAG, "onDestroy failed: $e")
    } finally {
      super.onDestroy()
    }
  }

  // 画面が持つ WebView と拡大表示をすべて閉じて破棄する（onDestroy と、メイン UI 異常終了の案内の表示で使う）。
  private fun teardownWebViews() {
    // 作っていなければ作らずに、拡大表示の重ね表示と画像の読み込みのスレッドを止める。
    safelyForTeardown { mediaLayerHost.destroyIfCreated() }
    // 未解決のファイル選択は null で解決する（WebView 側が待ち続けないように）
    safelyForTeardown { fileChooserLauncher.resolvePendingWithNull() }

    val columns = columnWebViewManager.takeAllForTeardown()
    val popupSnapshot = popupWebViewManager.takeAllForTeardown()
    val main = mainWebView
    mainWebView = null

    val targets = mutableListOf<WebViewTeardown.Target<WebView>>()
    for ((id, wv) in columns) {
      targets.add(
        WebViewTeardown.Target(wv, before = {
          columnWebViewManager.forgetColumnState(id)
        }),
      )
    }
    for ((id, wv) in popupSnapshot.popups) {
      targets.add(
        WebViewTeardown.Target(
          wv,
          before = { mediaLayerHost.forgetMediaSource(id) },
          // 破棄に失敗しても 1 回は Rust へ閉じたことを伝える
          after = { AppBridge.onPopupClosed(id) },
        ),
      )
    }
    // 退避中の投稿画面は、通常のポップアップと違い Rust へ閉じたことを伝えない（既存の破棄と同じ）
    popupSnapshot.stashedCompose?.let { (id, wv) ->
      targets.add(WebViewTeardown.Target(wv, before = { mediaLayerHost.forgetMediaSource(id) }))
    }
    // メイン UI は最後に破棄する
    main?.let { targets.add(WebViewTeardown.Target(it)) }

    // 補助 WebView は slot が覚えているものをその場で破棄する（次の処理に回した分は slot から外れている）
    safelyForTeardown { webViewFactory.popupHelperSlot.clear() }
    WebViewTeardown<WebView>(
      detach = { wv -> (wv.parent as? ViewGroup)?.removeView(wv) },
      destroy = { wv -> wv.destroy() },
      onError = { e -> Log.e(TAG, "onDestroy: WebView の破棄に失敗: $e") },
    ).run(targets)
  }

  private fun safelyForTeardown(step: () -> Unit) {
    try {
      step()
    } catch (e: Exception) {
      Log.e(TAG, "onDestroy step failed: $e")
    }
  }

  override fun onResume() {
    super.onResume()
    isInForeground = true
    // 背面でメイン UI の描画プロセスが落ちていたら、ここで画面ごと作り直す。
    // 新しいメイン UI が全カラムを作り直すため、カラムの作り直しの通知はせずに戻る
    if (mainRendererRecovery.onForeground() == MainRendererRecovery.Action.RECREATE) {
      recreate()
      return
    }
    apkInstaller.onForeground()
    mediaLayerHost.foreground()
    mainWebView?.evaluateJavascript(mainPageForegroundScript(true), null)
    // メイン画面の WebView の再開後に、背面で落ちたカラムの作り直しを要求する
    columnWebViewManager.onForeground()
  }

  // 回転や画面の大きさの変化では Activity は作り直されないため、ここで拡大表示を閉じる。
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    mediaLayerHost.configurationChanged(newConfig)
  }

  // メイン画面が戻る操作を処理しなかったときの従来の戻る処理
  private fun handleNativeBack() {
    // アクティブなカラム WebView が戻れる履歴を持っていれば戻る
    if (columnWebViewManager.goBackIfPossible()) return
    // それ以外はアプリをバックグラウンドへ（終了しない）
    moveTaskToBack(true)
  }

  // メイン画面の WebView（戻る操作の問い合わせ先）。WryActivity.onWebViewCreate で保持する
  private var mainWebView: WebView? = null

  // メイン UI の CSS px を px へ変換する倍率。画面分割などで resources の density はメイン WebView の
  // 実際の倍率と食い違うことがあるため、非推奨の WebView.scale を使う。UI スレッドから呼ぶこと。
  @Suppress("DEPRECATION")
  private fun mainCssScale(): Float = cssPxScale(mainWebView?.scale, resources.displayMetrics.density)

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    mainWebView = webView
    // メイン UI の文字の拡大（textZoom）を 100% に固定し、端末の文字サイズは document-start スクリプトで渡す。
    // 固定と受け渡しは対で行う。先にスクリプトを登録し、失敗したら固定しない（片方だけの状態にしない）。
    mainUiFontScalePlan(
      WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT),
      resources.configuration.fontScale,
      BuildConfig.DEBUG,
    )?.let { plan ->
      try {
        WebViewCompat.addDocumentStartJavaScript(webView, plan.script, plan.origins)
        webView.settings.textZoom = plan.textZoom
      } catch (e: Exception) {
        Log.w(TAG, "onWebViewCreate: failed to fix font scale: ${e.message}")
      }
    }
  }

  // AddAccount Activity を account_id を Intent Extra として渡して起動する。
  // AddAccount は "account-{accountId}" WebView Profile を使って独立したセッションでログインする。
  // X アプリのツイート画面を Intent で起動する。
  // X アプリが入っていれば X アプリで開き、未インストール時はブラウザにフォールバックする。
  fun launchComposeTweet() {
    runOnUiThread {
      val composeUri = Uri.parse("https://x.com/intent/tweet")
      try {
        val intent =
          Intent(Intent.ACTION_VIEW, composeUri).apply {
            setPackage("com.twitter.android")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        startActivity(intent)
      } catch (e: Exception) {
        try {
          startActivity(Intent(Intent.ACTION_VIEW, composeUri))
        } catch (ex: Exception) {
          Log.w(TAG, "launchComposeTweet: failed to open compose screen: ${ex.message}")
        }
      }
    }
  }

  fun launchAddAccount(accountId: String) {
    val intent = Intent(this, AddAccount::class.java)
    intent.putExtra("accountId", accountId)
    intent.putExtra("startedAt", SystemClock.elapsedRealtime())
    startActivity(intent)
  }

  // AddAccount Activity を再認証モードで起動する。expectedUserId が指定されている場合、
  // AddAccount 側でログイン後の xUserId と照合し、不一致なら Cookie を保存せず
  // reauth_mismatch センチネルを書く（アカウント誤認証によるなりすまし防止）。
  fun launchReauthAccount(
    accountId: String,
    expectedUserId: String?,
  ) {
    val intent = Intent(this, AddAccount::class.java)
    intent.putExtra("accountId", accountId)
    intent.putExtra("startedAt", SystemClock.elapsedRealtime())
    intent.putExtra("mode", "reauth")
    if (expectedUserId != null) intent.putExtra("expectedUserId", expectedUserId)
    startActivity(intent)
  }

  // 削除したアカウントのログイン状態を消し、プロファイルを次回起動時の削除に予約する（本体は AccountSessionRemover）。
  // 予約できなければ例外になり、Rust 側でエラーになる。JNI スレッドから呼ばれる。
  fun scheduleProfileDeletion(accountId: String) {
    accountSessionRemover.remove(accountId)
  }

  // 起動時に、ログイン状態が端末に残っていたアカウントの ID（改行区切り。本体は StoredAccounts）。
  fun storedAccountIds(): String = StoredAccounts.ids.joinToString("\n")

  // 削除を予約したプロファイルを消す。registeredAccountIds（改行区切り）は、いま設定に登録されているアカウント。
  // 登録に戻っているものは消さない。起動時に、Rust が設定を確定できたときだけ JNI スレッドから呼ばれる。
  fun runPendingProfileDeletions(registeredAccountIds: String) {
    val registered =
      registeredAccountIds
        .split("\n")
        .filter { it.isNotEmpty() }
        .map { getCookieProfileName(it) }
        .toSet()
    uiThread.runOnUiThread { WebViewProfiles.deleteLeftovers(PendingProfileDeletions(filesDir), registered) }
  }

  // 登録の無いアカウント（改行区切り）のログイン状態をまとめて消す。どれを消すかは Rust が決める。
  // 1 つでも失敗したら例外になり、Rust 側でエラーになる。JNI スレッドから呼ばれる。
  fun removeAccountSessions(accountIds: String) {
    accountSessionRemover.removeAll(accountIds.split("\n").filter { it.isNotEmpty() })
  }

  // GitHub Releases からダウンロードした APK でアプリを自己更新する（本体は ApkInstaller）。
  // 戻り値: 結果コード（ApkInstaller.RESULT_*）。ダウンロードを含めて同期的に処理するため、
  // Rust 側はブロッキングスレッドから呼ぶこと。
  fun downloadAndInstallApk(
    url: String,
    expectedSha256: String,
  ): String = apkInstaller.downloadAndInstallApk(url, expectedSha256)

  // 動画ダウンロード（Android）: 通知の許可が必要なら許可の画面を出す。結果は requestId 付きで Rust へ返る
  // （本体は VideoDownloadController）。
  fun requestVideoNotificationPermission(requestId: Long) {
    videoDownloadController.requestNotificationPermission(requestId)
  }

  // 動画ダウンロードの通知を表示できるか（アプリ設定の通知の案内用。本体は VideoDownloadController）。
  fun canShowVideoNotifications(): Boolean = videoDownloadController.canShowNotifications()

  // このアプリの通知の設定画面を開く。開けたら true。
  fun openNotificationSettings(): Boolean = videoDownloadController.openNotificationSettings()

  // 動画ダウンロード（Android）: SAF の保存ダイアログで保存先を 1 つ選んでもらう。結果は requestId 付きで Rust へ返る。
  fun pickVideoDestination(
    requestId: Long,
    fileName: String,
  ) {
    videoDownloadController.pickDestination(requestId, fileName)
  }

  // 動画ダウンロード（Android）: Rust がダウンロード済みの一時ファイルを、選ばれた保存先へ書き込む。
  // 書き込みは別スレッドで行い、結果は requestId 付きで Rust へ返る。
  fun writeVideoToDestination(
    requestId: Long,
    tempPath: String,
    uri: String,
  ) {
    videoDownloadController.writeToDestination(requestId, tempPath, uri)
  }

  // 動画ダウンロード（Android）: 保存に失敗・中断したとき、作られた保存先の文書を削除する。
  fun deleteVideoDestination(uri: String) {
    videoDownloadController.deleteDestination(uri)
  }

  // アカウントのプロファイルの CookieManager から twid Cookie を読み、X ユーザー ID を返す（本体は XUserIdDetector）。
  fun detectXUserId(accountId: String): String = xUserIdDetector.detectXUserId(accountId)

  // バックアップのエクスポート: Rust が書いた一時ファイルを、SAF で選んだ場所へコピーする（本体は BackupLaunchers）。
  fun startBackupExport(
    tempPath: String,
    suggestedFileName: String,
  ) {
    backupLaunchers.startBackupExport(tempPath, suggestedFileName)
  }

  // バックアップの読込: SAF で選んだファイルを maxBytes を超えた時点で打ち切りながら destPath へコピーする。
  fun startBackupImport(
    destPath: String,
    maxBytes: Long,
  ) {
    backupLaunchers.startBackupImport(destPath, maxBytes)
  }

  // 動画ダウンロード（Android）の Foreground Service を起動する。ダウンロード開始時に Rust 側から呼ぶ。
  fun notifyVideoDownloadStarted() {
    videoDownloadController.notifyStarted()
  }

  // 動画ダウンロードの進捗を通知に反映する。total が不明な場合は 0 以下を渡すこと。
  fun notifyVideoDownloadProgress(
    fileIndex: Int,
    fileCount: Int,
    current: Long,
    total: Long,
  ) {
    videoDownloadController.notifyProgress(fileIndex, fileCount, current, total)
  }

  // 動画ダウンロードの Foreground Service を終了する（成功/失敗いずれでも呼ぶ）。
  fun notifyVideoDownloadFinished() {
    videoDownloadController.notifyFinished()
  }

  // 動画の保存がすべて終わったことを通知する。names は保存したファイル名（", " 区切り）。
  fun notifyVideoDownloadCompleted(names: String) {
    videoDownloadController.notifyCompleted(names)
  }

  // 動画ダウンロードの失敗を通知する。Rust 側で失敗したとき、notifyVideoDownloadFinished の前に呼ぶ。
  fun notifyVideoDownloadFailed() {
    videoDownloadController.notifyFailed()
  }

  // ポップアップ WebView を全画面オーバーレイとして追加する（本体は PopupWebViewManager）。
  // JNI スレッドから呼ばれる。
  fun createPopupWebView(
    id: String,
    url: String,
    initScript: String,
    accountId: String,
  ) {
    popupWebViewManager.createPopupWebView(id, url, initScript, accountId)
  }

  // 指定 id のポップアップ WebView を削除する。JNI スレッドから呼ばれる。
  fun removePopupWebView(id: String) {
    popupWebViewManager.removePopupWebView(id)
  }

  // ポップアップ WebView を破棄せず非表示にして退避する（コンポーズ常駐用）。JNI スレッドから呼ばれる。
  fun hidePopupWebView(id: String) {
    popupWebViewManager.hidePopupWebView(id)
  }

  // 退避中の常駐コンポーズ WebView を再表示する。対象が無ければ false を返し、
  // 呼び出し側（Rust）が新規作成にフォールバックする。JNI スレッドから呼ばれる。
  fun reshowPopupWebView(
    id: String,
    url: String,
  ): Boolean = popupWebViewManager.reshowPopupWebView(id, url)

  // カラム WebView を content FrameLayout のオーバーレイとして追加する（本体は ColumnWebViewManager）。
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
    columnWebViewManager.createColumnWebView(id, url, widthDp, heightDp, initScript, visible, accountId)
  }

  // カラム WebView を削除する。
  fun removeColumnWebView(id: String) {
    columnWebViewManager.removeColumnWebView(id)
  }

  // メイン UI（wry の WebView）の描画プロセスが落ちたときに、生成コードの RustWebViewClient から呼ばれる。UI スレッド。
  // 落ちた WebView は使い直せないため、画面ごと作り直す（古い WebView の破棄は onDestroy に任せる）。
  // 例外を外へ出すとアプリが落ちるため、全体を try で囲む。
  fun onMainRendererGone(didCrash: Boolean) {
    try {
      Log.e(TAG, "main renderer gone: didCrash=$didCrash foreground=$isInForeground")
      when (mainRendererRecovery.onRendererGone(isInForeground)) {
        MainRendererRecovery.Action.RECREATE -> if (!isDestroyed) recreate()
        MainRendererRecovery.Action.GIVE_UP -> showMainRendererGoneNotice()
        MainRendererRecovery.Action.DEFER -> Log.e(TAG, "main renderer gone: recreate deferred until resume")
        MainRendererRecovery.Action.NONE -> Unit
      }
    } catch (e: Exception) {
      Log.e(TAG, "onMainRendererGone failed: $e")
    }
  }

  // 作り直しをやめたとき、画面の破棄（onDestroy）と同じ範囲を閉じて破棄し、案内と「閉じる」を画面全体に出す。
  // 配色は端末のダーク設定に従う（テーマの属性色）。文言は端末の言語の文字列リソース。
  private fun showMainRendererGoneNotice() {
    if (isDestroyed) return
    safelyForTeardown { teardownWebViews() }
    safelyForTeardown { swipeBarController.remove() }
    val colors = obtainStyledAttributes(intArrayOf(android.R.attr.colorBackground, android.R.attr.textColorPrimary))
    val background = colors.getColor(0, Color.BLACK)
    val textColor = colors.getColor(1, Color.WHITE)
    colors.recycle()

    val padding = dpToPx(RENDERER_GONE_NOTICE_PADDING_DP)
    val notice =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setBackgroundColor(background)
        setPadding(padding, padding, padding, padding)
        // 下に重なる操作を受けない
        isClickable = true
        isFocusable = true
      }
    notice.addView(
      TextView(this).apply {
        text = getString(R.string.main_renderer_gone_message)
        setTextColor(textColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, RENDERER_GONE_NOTICE_TEXT_SIZE_SP)
        gravity = Gravity.CENTER
      },
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
    )
    notice.addView(
      Button(this).apply {
        text = getString(R.string.main_renderer_gone_close)
        minimumHeight = dpToPx(RENDERER_GONE_NOTICE_BUTTON_MIN_HEIGHT_DP)
        setOnClickListener { finishAndRemoveTask() }
      },
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        topMargin = padding
      },
    )
    contentRoot.addView(notice, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
  }

  // 描画プロセスが落ちた WebView の後始末。UI スレッドから呼ぶこと。
  // 落ちた WebView は使えないため、種別に応じて破棄する。例外を外へ出すとアプリが落ちるため内側で処理する。
  // sourceHidden は evaluateJavascript を呼ぶので使わない。
  private fun handleRendererGone(
    view: WebView,
    didCrash: Boolean,
  ) {
    try {
      Log.e(TAG, "render process gone: didCrash=$didCrash")
      if (columnWebViewManager.handleRendererGone(view)) return
      // ポップアップ / 退避中の投稿画面は閉じる（次に開くと新規作成になる）
      if (popupWebViewManager.handleRendererGone(view)) return
      // 補助 WebView など、どれでもない WebView。ここで破棄するので、覚えている参照も消す
      webViewFactory.popupHelperSlot.forget(view)
      (view.parent as? ViewGroup)?.removeView(view)
      view.destroy()
    } catch (e: Exception) {
      Log.e(TAG, "handleRendererGone failed: $e")
    }
  }

  // カラム WebView を表示し、位置・サイズを更新する（本体は ColumnWebViewManager）。
  fun showColumnWebView(
    id: String,
    xDp: Int,
    yDp: Int,
    widthDp: Int,
    heightDp: Int,
  ) {
    columnWebViewManager.showColumnWebView(id, xDp, yDp, widthDp, heightDp)
  }

  // カラム WebView を非表示にする（本体は ColumnWebViewManager）。
  fun hideColumnWebView(id: String) {
    columnWebViewManager.hideColumnWebView(id)
  }

  // Rust が検証と文言を済ませた内容で重ね表示を出す（本体は MediaLayerHost）。JNI スレッドから呼ばれる。
  fun showMediaLayer(
    sourceId: String,
    specJson: String,
  ) {
    mediaLayerHost.showMediaLayer(sourceId, specJson)
  }

  // 実効表示列数が 2 以上か（メディアのポップアップ表示の有効条件）をカラムへ配布する。
  // React → Tauri コマンド → Rust JNI から呼ばれる。
  fun setMediaPopupActive(active: Boolean) {
    mediaLayerHost.setMediaPopupActive(active)
  }

  // スワイプバーのネイティブオーバーレイを更新する（本体は SwipeBarController）。
  fun setSwipeBarOverlay(
    visible: Boolean,
    yDp: Int,
    heightDp: Int,
    opacityPercent: Int,
    darkTheme: Boolean,
  ) {
    swipeBarController.setSwipeBarOverlay(visible, yDp, heightDp, opacityPercent, darkTheme)
  }

  // スワイプによるカラム遷移が確定したときの視覚フラッシュ演出をトリガーする（本体は SwipeBarController）。
  fun setSwipeBarFlash(direction: String) {
    swipeBarController.setSwipeBarFlash(direction)
  }

  // View の重なり順（Z順）の不変条件「拡大表示 > popup > overlay(スワイプバー) > column > main」を
  // ここに集約する。bringToFront() は呼ぶたびにその View を最前面に動かすため、
  // 最後に呼んだものが最終的に最前面になる（popup 群を最後に呼ぶことで overlay より手前にする）。
  // カラム / ポップアップ / スワイプバー / 拡大表示の各クラスが View を追加した直後に（コンストラクタで渡した
  // コールバック経由で）呼ぶことで、recreateAllWebviews 等で新しい View が追加された場合も不変条件を保つ。
  private fun restoreOverlayOrder() {
    swipeBarController.bringToFront()
    popupWebViewManager.bringToFront()
    mediaLayerHost.bringToFront()
  }

  // カラム WebView で JavaScript を評価する（本体は ColumnWebViewManager）。
  fun evalInColumnWebView(
    id: String,
    script: String,
  ) {
    columnWebViewManager.evalInColumnWebView(id, script)
  }

  // Profile API 非対応端末で、アクティブカラムのアカウントに CookieManager を切り替える。
  // showColumnWebView とは独立して呼び出せるため WebView の表示状態に影響しない。
  fun setAccountCookies(accountId: String) {
    if (WebViewProfiles.isSupported || accountId.isEmpty()) return
    // JNI スレッドには Looper が無く、removeAllCookies のコールバックが使えないため UI スレッドで行う
    uiThread.runOnUiThread { webViewFactory.setCookieForAccount(accountId) }
  }

  // Profile API（アカウントごとのセッション分離）対応可否を返す。
  // Rust の is_webview_profile_supported コマンドから JNI 経由で呼ばれる。
  fun isWebViewProfileSupported(): Boolean = WebViewProfiles.isSupported

  companion object {
    private const val TAG = "MainActivity"

    // メイン UI の描画プロセス異常終了の案内の寸法。
    private const val RENDERER_GONE_NOTICE_PADDING_DP = 24
    private const val RENDERER_GONE_NOTICE_BUTTON_MIN_HEIGHT_DP = 48
    private const val RENDERER_GONE_NOTICE_TEXT_SIZE_SP = 16f
  }
}