package com.natsuyasai.multicolumnx

import android.annotation.SuppressLint
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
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
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.natsuyasai.multicolumnx.account.AddAccount
import com.natsuyasai.multicolumnx.account.WebViewProfiles
import com.natsuyasai.multicolumnx.account.XUserIdDetector
import com.natsuyasai.multicolumnx.backup.BackupLaunchers
import com.natsuyasai.multicolumnx.bridge.ApiRateLimitBridge
import com.natsuyasai.multicolumnx.bridge.BRIDGE_ALLOWED_ORIGIN_RULES
import com.natsuyasai.multicolumnx.bridge.MediaPopupBridge
import com.natsuyasai.multicolumnx.bridge.MediaPreviewBridge
import com.natsuyasai.multicolumnx.bridge.PopupSessionBridge
import com.natsuyasai.multicolumnx.bridge.VideoDownloadRequestBridge
import com.natsuyasai.multicolumnx.bridge.acceptBridgeMessage
import com.natsuyasai.multicolumnx.bridge.exposeBridge
import com.natsuyasai.multicolumnx.bridge.readMediaPreviewMessage
import com.natsuyasai.multicolumnx.bridge.shouldExposeBridge
import com.natsuyasai.multicolumnx.column.ColumnRendererRecovery
import com.natsuyasai.multicolumnx.column.ColumnTouchResolver
import com.natsuyasai.multicolumnx.column.columnWebViewInitialVisibility
import com.natsuyasai.multicolumnx.media.MediaGestureGate
import com.natsuyasai.multicolumnx.media.MediaLayer
import com.natsuyasai.multicolumnx.media.MediaPopupFlagSync
import com.natsuyasai.multicolumnx.media.parseMediaLayerSpec
import com.natsuyasai.multicolumnx.swipe.SwipeBarController
import com.natsuyasai.multicolumnx.update.ApkInstaller
import com.natsuyasai.multicolumnx.util.ActivityUiThread
import com.natsuyasai.multicolumnx.util.WebViewTeardown
import com.natsuyasai.multicolumnx.util.dpToPx
import com.natsuyasai.multicolumnx.util.isComposePostUrl
import com.natsuyasai.multicolumnx.util.runSyncOnThread
import com.natsuyasai.multicolumnx.videodownload.VideoDownloadController
import com.natsuyasai.multicolumnx.web.FileChooserLauncher
import com.natsuyasai.multicolumnx.web.WebViewFactory
import java.util.concurrent.ConcurrentHashMap

class MainActivity : TauriActivity() {
  internal val contentRoot: FrameLayout
    get() = window.decorView.findViewById(android.R.id.content)

  private val columnWebViews = ConcurrentHashMap<String, WebView>()

  // 複数カラム表示フラグ（メディアのポップアップ表示の有効条件）の唯一の保持者。
  // 値の更新・カラムの登録解除はすべて UI スレッドで行い、作成と更新の競合を避ける。
  private val mediaPopupFlagSync =
    MediaPopupFlagSync<ScriptHandler>(
      installOnLoad = { id, script ->
        columnWebViews[id]
          ?.takeIf { WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) }
          ?.let { WebViewCompat.addDocumentStartJavaScript(it, script, setOf("*")) }
      },
      removeOnLoad = { it.remove() },
      evaluateNow = { id, script -> columnWebViews[id]?.evaluateJavascript(script, null) },
    )

  // カラムの描画プロセスが落ちたとき、Rust（→ React）へ作り直しを要求するタイミングを決める。
  // 背面で落ちた分は前面に戻るまで保留する。UI スレッドからのみ操作する。
  private val columnRendererRecovery =
    ColumnRendererRecovery { AppBridge.onColumnRendererGone(it) }

  // メイン UI の描画プロセスが落ちたとき、画面の作り直し・前面に戻るまでの保留・案内の表示を決める。
  // 落ちた時刻の履歴は画面の作り直しをまたいで残す（プロセス内）。UI スレッドからのみ操作する。
  private val mainRendererRecovery =
    MainRendererRecovery({ SystemClock.elapsedRealtime() }, MainRendererGoneHistory.times)

  // ポップアップ WebView スタック（表示順に積む）。UI スレッドからのみ操作する。
  private val popupWebViews = ArrayDeque<Pair<String, WebView>>()

  // 常駐コンポーズ WebView（閉じる操作で destroy せず退避し、次回表示で再利用する）。
  // UI スレッドからのみ操作する。
  private var persistentComposeWebView: Pair<String, WebView>? = null

  // 現在表示中のカラム WebView の ID（showColumnWebView 呼び出し時に更新）。
  // 戻るボタン時の canGoBack 判定に使う。UI スレッドからのみアクセスする。
  private var activeColumnWebViewId: String? = null

  // 指で操作されたカラムを選択中にするかの判定（全カラムで共有）。UI スレッドからのみアクセスする。
  private val columnTouchResolver = ColumnTouchResolver()

  // 拡大表示の要求が長押し中の指から来たかを確かめる指の記録。UI スレッドからのみアクセスする。
  // slop は Activity の初期化後でないと取れないため、初めて使うときに作る。
  private val mediaGestureGate by lazy { MediaGestureGate(ViewConfiguration.get(this).scaledTouchSlop.toFloat()) }

  // 拡大表示と長押しメニューの重ね表示。UI スレッドからのみアクセスする。
  private val mediaLayerHolder = lazy { MediaLayer(this) }
  private val mediaLayer by mediaLayerHolder

  // 重ね表示を出すときに操作を取り消した WebView。指が離れるまで、残りの操作を渡さない。
  private val cancelledGestures = HashSet<String>()

  private var isInForeground = false

  private val uiThread = ActivityUiThread(this)

  private val apkInstaller = ApkInstaller(this, uiThread)

  private val swipeBarController =
    SwipeBarController(
      context = this,
      contentRoot = { contentRoot },
      isDestroyed = { isDestroyed },
      uiThread = uiThread,
      restoreOverlayOrder = { restoreOverlayOrder() },
    )

  private val videoDownloadController = VideoDownloadController(this, this, uiThread)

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

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    AppBridge.initContext(this)

    val density = resources.displayMetrics.density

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

      // カラム WebView の CSS 処理（オーバーレイ・タブバー位置）のために
      // Rust 側にも dp 値を通知する
      val topDp = (systemBars.top / density + 0.5f).toInt()
      val bottomDp = (systemBars.bottom / density + 0.5f).toInt()
      Log.d(TAG, "insets top=${systemBars.top}px -> ${topDp}dp  bottom=${systemBars.bottom}px -> ${bottomDp}dp")
      AppBridge.onInsets(topDp, bottomDp)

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
          if (mediaLayer.controller.handleBack()) return
          // 2. ポップアップが開いていれば最前面を閉じる
          if (closeTopPopupWebView()) return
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
    columnRendererRecovery.onBackground()
    isInForeground = false
    mediaLayer.controller.background()
    super.onPause()
  }

  // この画面が持つ WebView をすべて画面から外して破棄する（構成の変更による作り直しでも、
  // アプリの終了でも同じ）。wry は WebView の destroy() を呼ばないため、ここで破棄しないと残り続ける。
  // 破棄は同期的に行う（post すると破棄済みの画面に対する処理になる）。
  // 先に表を空にしてから破棄する（途中で例外が出ても表に残さず、破棄済みの画面への要求にも使わせない）。
  override fun onDestroy() {
    try {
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
    safelyForTeardown { if (mediaLayerHolder.isInitialized()) mediaLayer.destroy() }
    // 未解決のファイル選択は null で解決する（WebView 側が待ち続けないように）
    safelyForTeardown { fileChooserLauncher.resolvePendingWithNull() }

    val columns = columnWebViews.entries.map { it.key to it.value }
    val popups = popupWebViews.toList()
    val stashedCompose = persistentComposeWebView
    val main = mainWebView
    columnWebViews.clear()
    popupWebViews.clear()
    persistentComposeWebView = null
    mainWebView = null
    activeColumnWebViewId = null

    val targets = mutableListOf<WebViewTeardown.Target<WebView>>()
    for ((id, wv) in columns) {
      targets.add(
        WebViewTeardown.Target(wv, before = {
          columnTouchResolver.forget(id)
          forgetMediaSource(id)
          mediaPopupFlagSync.unregisterColumn(id)
        }),
      )
    }
    for ((id, wv) in popups) {
      targets.add(
        WebViewTeardown.Target(
          wv,
          before = { forgetMediaSource(id) },
          // 破棄に失敗しても 1 回は Rust へ閉じたことを伝える
          after = { AppBridge.onPopupClosed(id) },
        ),
      )
    }
    // 退避中の投稿画面は、通常のポップアップと違い Rust へ閉じたことを伝えない（既存の破棄と同じ）
    stashedCompose?.let { (id, wv) ->
      targets.add(WebViewTeardown.Target(wv, before = { forgetMediaSource(id) }))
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
    mediaLayer.controller.foreground()
    // メイン画面の WebView の再開後に、背面で落ちたカラムの作り直しを要求する
    columnRendererRecovery.onForeground()
  }

  // 回転や画面の大きさの変化では Activity は作り直されないため、ここで拡大表示を閉じる。
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    mediaLayer.configurationChanged(newConfig)
  }

  // メイン画面が戻る操作を処理しなかったときの従来の戻る処理
  private fun handleNativeBack() {
    // アクティブなカラム WebView が戻れる履歴を持っていれば戻る
    val activeWv = activeColumnWebViewId?.let { columnWebViews[it] }
    if (activeWv != null && activeWv.canGoBack()) {
      activeWv.goBack()
      return
    }
    // それ以外はアプリをバックグラウンドへ（終了しない）
    moveTaskToBack(true)
  }

  // メイン画面の WebView（戻る操作の問い合わせ先）。WryActivity.onWebViewCreate で保持する
  private var mainWebView: WebView? = null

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
    intent.putExtra("mode", "reauth")
    if (expectedUserId != null) intent.putExtra("expectedUserId", expectedUserId)
    startActivity(intent)
  }

  // GitHub Releases からダウンロードした APK でアプリを自己更新する（本体は ApkInstaller）。
  fun downloadAndInstallApk(
    url: String,
    expectedSha256: String,
  ) {
    apkInstaller.downloadAndInstallApk(url, expectedSha256)
  }

  // Rust 側で HTTP ダウンロード済みの一時ファイル（tempPath）を、SAF の保存ダイアログで
  // ユーザーが選んだ場所へコピーする。動画ダウンロード機能（Android）で使う（本体は VideoDownloadController）。
  // mimeType は CreateDocument("*/*") を使う現状は未使用だが、将来 MIME を絞り込む拡張に
  // 備えて JNI 呼び出しシグネチャとして受け取っておく。
  fun saveDownloadedVideo(
    tempPath: String,
    suggestedFileName: String,
    @Suppress("UNUSED_PARAMETER") mimeType: String,
  ) {
    videoDownloadController.saveDownloadedVideo(tempPath, suggestedFileName)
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

  // 動画ダウンロードの失敗を通知する。Rust 側で失敗したとき、notifyVideoDownloadFinished の前に呼ぶ。
  fun notifyVideoDownloadFailed() {
    videoDownloadController.notifyFailed()
  }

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
    if (isDestroyed) return
    runOnUiThreadSync {
      if (isDestroyed) return@runOnUiThreadSync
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
                { popupId, selectedAccountId, currentUrl ->
                  AppBridge.onPopupSwitchSession(popupId, selectedAccountId, currentUrl)
                },
                { accountId, snapshot ->
                  AppBridge.onOfficialSettingsReport(accountId, snapshot)
                },
                { popupId -> removePopupWebView(popupId) },
                { payloadJson -> AppBridge.onVideoDownloadRequest(payloadJson) },
              )
            exposeBridge(wv, POPUP_BRIDGE_JS_NAME) { popupBridge.handle(it) }
            // 投稿ウィンドウは拡大表示の対象外
            if (!id.startsWith(COMPOSE_LABEL_PREFIX)) exposeMediaPreviewBridge(wv, id)
          } else {
            Log.w(TAG, "WEB_MESSAGE_LISTENER unsupported; popup native bridge disabled ($id)")
          }
        }
      val params =
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT,
        )
      contentRoot.addView(webView, params)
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
    runOnUiThreadSync {
      val idx = popupWebViews.indexOfFirst { it.first == id }
      if (idx >= 0) {
        // 公式設定ポップアップの追跡と一致しない場合は handle_popup_closed 側で無視される
        // （アカウント切替時は破棄前に追跡ラベルが付け替え済みのため誤検知しない）。
        destroyPopupAndNotify(id, popupWebViews.removeAt(idx).second)
        return@runOnUiThreadSync
      }
      persistentComposeWebView?.takeIf { it.first == id }?.let { pair ->
        forgetMediaSource(id)
        detachAndDestroy(pair.second)
        persistentComposeWebView = null
      }
    }
  }

  // ポップアップ WebView を破棄せず非表示にして退避する（コンポーズ常駐用）。JNI スレッドから呼ばれる。
  fun hidePopupWebView(id: String) {
    runOnUiThreadSync { hidePopupWebViewInternal(id) }
  }

  // hidePopupWebView の内部実装。UI スレッドから直接呼ぶ場合（closeTopPopupWebView 経由）は
  // こちらを使い、runOnUiThreadSync の二重ラップを避ける。
  private fun hidePopupWebViewInternal(id: String) {
    val idx = popupWebViews.indexOfFirst { it.first == id }
    if (idx < 0) return
    val pair = popupWebViews.removeAt(idx)
    forgetMediaSource(id)
    pair.second.onPause() // 非表示中の JS タイマー・API コールを抑制
    pair.second.visibility = View.GONE
    // 旧退避分が残っていれば destroy してから置き換える（リーク防止）
    persistentComposeWebView?.takeIf { it.first != pair.first }?.second?.let {
      detachAndDestroy(it)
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
    forgetMediaSource(id)
    detachAndDestroy(webView)
    AppBridge.onPopupClosed(id)
  }

  // WebView を contentRoot から外して破棄する。UI スレッドから呼ぶこと。
  private fun detachAndDestroy(webView: WebView) {
    contentRoot.removeView(webView)
    webView.destroy()
  }

  // 退避中の常駐コンポーズ WebView を再表示する。表示中 URL がコンポーズページ以外なら URL へ遷移する。
  // JNI スレッドから呼ばれる。対象が無ければ false を返し、呼び出し側（Rust）が新規作成にフォールバックする。
  fun reshowPopupWebView(
    id: String,
    url: String,
  ): Boolean {
    var shown = false
    if (isDestroyed) return false
    runOnUiThreadSync {
      if (isDestroyed) return@runOnUiThreadSync
      val pair = persistentComposeWebView
      if (pair != null && pair.first == id) {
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
    if (isDestroyed) return
    runOnUiThreadSync {
      if (isDestroyed) return@runOnUiThreadSync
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
            exposeMediaPreviewBridge(wv, id)
          } else {
            Log.w(TAG, "WEB_MESSAGE_LISTENER unsupported; column native bridge disabled ($id)")
          }
        }

      val params = FrameLayout.LayoutParams(dpToPx(widthDp), dpToPx(heightDp))

      contentRoot.addView(webView, params)
      restoreOverlayOrder()
      columnWebViews[id] = webView
      attachColumnTouchListener(id, webView)
      // 最初の文書ロードに現在の複数カラム表示フラグを載せる（loadUrl より前に登録する）。
      mediaPopupFlagSync.registerColumn(id)

      webViewFactory.loadUrlForAccount(webView, url, accountId, profileApplied)
    }
  }

  // 拡大表示の要求を受けるブリッジ。送信元は JS の申告でなく、閉包に持つ id を使う。
  // WEB_MESSAGE_LISTENER の対応は呼び出し側（shouldExposeBridge）が確認する。
  @SuppressLint("RequiresFeature")
  private fun exposeMediaPreviewBridge(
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
  private fun recordMediaGesture(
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

  @SuppressLint("ClickableViewAccessibility")
  private fun attachPopupTouchListener(
    id: String,
    webView: WebView,
  ) {
    webView.setOnTouchListener { _, event -> recordMediaGesture(id, event) }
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
    columnWebViews[id]?.takeIf { it.visibility == View.VISIBLE }
      ?: popupWebViews.lastOrNull()?.takeIf { it.first == id }?.second

  // 要求元のカラムかポップアップの WebView で JavaScript を評価する。UI スレッドから呼ぶ。
  internal fun evalInSourceWebView(
    id: String,
    script: String,
  ) {
    val webView = columnWebViews[id] ?: popupWebViews.firstOrNull { it.first == id }?.second
    webView?.evaluateJavascript(script, null)
  }

  // 要求元の WebView が無くなる、または隠れるときの拡大表示の後始末。
  private fun forgetMediaSource(id: String) {
    mediaLayer.controller.sourceRemoved(id)
    forgetMediaGesture(id)
  }

  private fun forgetMediaGesture(id: String) {
    mediaGestureGate.forget(id)
    cancelledGestures.remove(id)
  }

  // Rust が検証と文言を済ませた内容で重ね表示を出す。JNI スレッドから呼ばれる。
  fun showMediaLayer(
    sourceId: String,
    specJson: String,
  ) {
    runOnUiThread {
      if (isDestroyed) return@runOnUiThread
      val spec = parseMediaLayerSpec(specJson) ?: return@runOnUiThread
      val source = visibleSourceWebView(sourceId) ?: return@runOnUiThread
      if (!isInForeground) return@runOnUiThread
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
      val consumed = recordMediaGesture(id, event)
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
      windowWidth = window.decorView.width,
      leftEdgePx = gestures?.left ?: 0,
      rightEdgePx = gestures?.right ?: 0,
    )
  }

  // カラム WebView を削除する。
  fun removeColumnWebView(id: String) {
    runOnUiThreadSync {
      columnRendererRecovery.forget(id)
      destroyColumnWebView(id)
    }
  }

  // カラム WebView を画面から外して破棄し、管理表からも外す。UI スレッドから呼ぶこと。
  // 描画プロセスの死亡時にも使う（表に残すと createColumnWebView が「既に存在する」と判断して作り直さない）。
  private fun destroyColumnWebView(id: String) {
    columnTouchResolver.forget(id)
    forgetMediaSource(id)
    mediaPopupFlagSync.unregisterColumn(id)
    columnWebViews[id]?.let { wv ->
      detachAndDestroy(wv)
      columnWebViews.remove(id)
    }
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
      val columnId = columnWebViews.entries.firstOrNull { it.value === view }?.key
      if (columnId != null) {
        destroyColumnWebView(columnId)
        columnRendererRecovery.onRendererGone(columnId)
        return
      }
      // ポップアップ / 退避中の投稿画面は閉じる（次に開くと新規作成になる）
      val popupId =
        popupWebViews.firstOrNull { it.second === view }?.first
          ?: persistentComposeWebView?.takeIf { it.second === view }?.first
      if (popupId != null) {
        removePopupWebView(popupId)
        return
      }
      // 補助 WebView など、どれでもない WebView。ここで破棄するので、覚えている参照も消す
      webViewFactory.popupHelperSlot.forget(view)
      (view.parent as? ViewGroup)?.removeView(view)
      view.destroy()
    } catch (e: Exception) {
      Log.e(TAG, "handleRendererGone failed: $e")
    }
  }

  // カラム WebView を表示し、位置・サイズを更新する（xDp/yDp は CSS px = dp）。
  // onResume() で JS タイマーを再開してから表示する。
  fun showColumnWebView(
    id: String,
    xDp: Int,
    yDp: Int,
    widthDp: Int,
    heightDp: Int,
  ) {
    runOnUiThread {
      if (isDestroyed) return@runOnUiThread
      activeColumnWebViewId = id
      columnWebViews[id]?.let { wv ->
        (wv.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
          params.width = dpToPx(widthDp)
          params.height = dpToPx(heightDp)
          params.leftMargin = dpToPx(xDp)
          params.topMargin = dpToPx(yDp)
          wv.layoutParams = params
        }
        wv.onResume()
        // paused 中に評価されなかった可能性に備えて、表示時に現在値を再適用する。
        mediaPopupFlagSync.reapply(id)
        wv.visibility = View.VISIBLE
        wv.requestLayout()
      }
    }
  }

  // カラム WebView を非表示にする（View.GONE でレイアウトから除外）。
  // onPause() で JS タイマーを停止し、非表示中のバックグラウンド API コールを抑制する。
  fun hideColumnWebView(id: String) {
    runOnUiThread {
      // 隠すカラムが要求元なら、WebView を止める前に重ね表示を閉じて知らせる
      mediaLayer.controller.sourceHidden(id)
      forgetMediaGesture(id)
      columnWebViews[id]?.let { wv ->
        wv.onPause()
        wv.visibility = View.GONE
      }
    }
  }

  // 実効表示列数が 2 以上か（メディアのポップアップ表示の有効条件）をカラムへ配布する。
  // React → Tauri コマンド → Rust JNI から呼ばれる。
  fun setMediaPopupActive(active: Boolean) {
    runOnUiThread { mediaPopupFlagSync.setActive(active) }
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
  // createColumnWebView / createPopupWebView の両方（contentRoot.addView 直後）から呼ぶことで、
  // recreateAllWebviews 等で新しい View が追加された場合も不変条件を保つ。
  internal fun restoreOverlayOrder() {
    swipeBarController.bringToFront()
    popupWebViews.forEach { it.second.bringToFront() }
    persistentComposeWebView?.second?.bringToFront()
    mediaLayer.bringToFront()
  }

  // カラム WebView で JavaScript を評価する。
  fun evalInColumnWebView(
    id: String,
    script: String,
  ) {
    runOnUiThread {
      columnWebViews[id]?.evaluateJavascript(script, null)
    }
  }

  // Profile API 非対応端末で、アクティブカラムのアカウントに CookieManager を切り替える。
  // showColumnWebView とは独立して呼び出せるため WebView の表示状態に影響しない。
  fun setAccountCookies(accountId: String) {
    if (WebViewProfiles.isSupported || accountId.isEmpty()) return
    webViewFactory.setCookieForAccount(accountId)
  }

  // Profile API（アカウントごとのセッション分離）対応可否を返す。
  // Rust の is_webview_profile_supported コマンドから JNI 経由で呼ばれる。
  fun isWebViewProfileSupported(): Boolean = WebViewProfiles.isSupported

  internal fun runOnUiThreadSync(action: () -> Unit) {
    runSyncOnThread(::runOnUiThread, action)
  }

  companion object {
    private const val TAG = "MainActivity"

    // メイン UI の描画プロセス異常終了の案内の寸法。
    private const val RENDERER_GONE_NOTICE_PADDING_DP = 24
    private const val RENDERER_GONE_NOTICE_BUTTON_MIN_HEIGHT_DP = 48
    private const val RENDERER_GONE_NOTICE_TEXT_SIZE_SP = 16f

    // popup_toolbar.ts が参照する window.__mcxPopupBridge と一致させること。
    private const val POPUP_BRIDGE_JS_NAME = "__mcxPopupBridge"

    // video_long_press_menu.ts が参照する window.__mcxVideoDownloadBridge と一致させること。
    private const val VIDEO_DOWNLOAD_BRIDGE_JS_NAME = "__mcxVideoDownloadBridge"

    // api_rate_limit_monitor.ts が参照する window.__mcxApiRateLimitBridge と一致させること。
    private const val API_RATE_LIMIT_BRIDGE_JS_NAME = "__mcxApiRateLimitBridge"

    // image_popup.ts / video_long_press_menu.ts が参照する window.__mcxMediaPopupBridge と一致させること。
    private const val MEDIA_POPUP_BRIDGE_JS_NAME = "__mcxMediaPopupBridge"

    // media_preview_touch.ts が参照する window.__mcxMediaPreviewBridge と一致させること。
    private const val MEDIA_PREVIEW_BRIDGE_JS_NAME = "__mcxMediaPreviewBridge"

    // 常駐コンポーズ WebView のラベルプレフィックス。Rust 側 labels::COMPOSE_PREFIX と一致させること。
    private const val COMPOSE_LABEL_PREFIX = "compose-"
  }
}