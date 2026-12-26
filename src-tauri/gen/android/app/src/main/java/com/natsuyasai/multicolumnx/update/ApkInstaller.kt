package com.natsuyasai.multicolumnx.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.annotation.VisibleForTesting
import androidx.core.content.FileProvider
import com.natsuyasai.multicolumnx.util.UiThread
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * GitHub Releases からダウンロードした APK でアプリを自己更新する。
 * [context] には画面（Activity）を渡す（インストーラや設定画面を画面から起動するため）。
 */
class ApkInstaller(
  private val context: Context,
  private val uiThread: UiThread,
  // 「提供元不明アプリのインストール」が許可済みか。Android 7.0 以前は設定が別（常に許可扱い）。
  private val canInstallPackages: () -> Boolean = {
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
      context.packageManager.canRequestPackageInstalls()
  },
  // ダウンロード先ファイルの決定とダウンロード処理。テストで差し替える。
  private val apkFile: () -> File = { defaultApkFile(context) },
  private val download: (String, File) -> Unit = ::downloadToFile,
  // インストーラの起動。失敗したら例外を投げる。テストで差し替える。
  private val launchInstaller: (File) -> Unit = { context.startActivity(apkInstallIntent(context, it)) },
) {
  // 提供元不明アプリのインストール許可が無ければ設定画面へ誘導して [RESULT_INSTALL_PERMISSION_REQUIRED] を返す。
  // 許可済みなら APK をダウンロードしてハッシュを検証し、インストーラを起動してから [RESULT_STARTED] を返す
  // （背面にいるときは、前面に戻ったときの起動を予約して [RESULT_STARTED] を返す）。
  // ダウンロードは呼び出しスレッド（Rust の JNI 呼び出し元＝UI スレッド以外）で同期的に行う。
  // 失敗の種別を戻り値で返すのは、JS（更新ダイアログ）へ結果を伝えて「更新中…」のまま固まらせないため。
  // UI スレッドから呼ばないこと。
  fun downloadAndInstallApk(
    url: String,
    expectedSha256: String,
  ): String {
    // Android 8.0+ は「提供元不明アプリのインストール」許可が必要。未許可なら設定へ誘導する。
    if (!canInstallPackages()) {
      openUnknownAppSourcesSettings()
      return RESULT_INSTALL_PERMISSION_REQUIRED
    }
    val apk = apkFile()
    try {
      download(url, apk)
    } catch (e: Exception) {
      Log.e(TAG, "downloadAndInstallApk: download failed: ${e.message}")
      apk.delete()
      return RESULT_DOWNLOAD_FAILED
    }
    if (!ApkHashVerifier.verify(apk, expectedSha256)) {
      Log.e(TAG, "downloadAndInstallApk: sha256 mismatch, aborting install")
      apk.delete()
      return RESULT_HASH_MISMATCH
    }
    // startActivity の例外は UI スレッド側で起きるため、そこで捕まえて結果コードへ変える。
    var launched = false
    try {
      uiThread.runOnUiThreadSync {
        try {
          // 背面からの画面の起動は、Android 10 以降では例外なしに抑止される。前面に戻るまで待つ
          // （ダウンロード中に画面が作り直されていれば、この画面ではなく、いま前面の画面から起動する）
          foreground?.launchInstaller?.invoke(apk) ?: run { waitingApk = apk }
          launched = true
        } catch (e: Exception) {
          Log.e(TAG, "downloadAndInstallApk: cannot start installer: ${e.message}")
        }
      }
    } catch (e: Exception) {
      Log.e(TAG, "downloadAndInstallApk: the UI thread did not respond: ${e.message}")
    }
    if (!launched) {
      apk.delete()
      return RESULT_INSTALLER_LAUNCH_FAILED
    }
    return RESULT_STARTED
  }

  // 「提供元不明アプリのインストール」の設定画面を開く。
  private fun openUnknownAppSourcesSettings() {
    uiThread.runOnUiThread {
      try {
        context.startActivity(
          Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}"),
          ),
        )
      } catch (e: Exception) {
        Log.w(TAG, "downloadAndInstallApk: cannot open unknown sources settings: ${e.message}")
      }
    }
  }

  /**
   * 画面が前面に戻ったときに UI スレッドで呼ぶ。背面にいる間に準備できた APK があれば、インストーラを起動する。
   */
  fun onForeground() {
    foreground = this
    val apk = waitingApk ?: return
    waitingApk = null
    try {
      launchInstaller(apk)
    } catch (e: Exception) {
      Log.e(TAG, "onForeground: cannot start installer: ${e.message}")
      apk.delete()
    }
  }

  /** 画面が背面に回ったときに UI スレッドで呼ぶ。すでに別の画面が前面なら何もしない。 */
  fun onBackground() {
    if (foreground === this) foreground = null
  }

  companion object {
    // 前面の画面の ApkInstaller。ダウンロードを始めた画面が作り直されても、前面かどうかを正しく判定するため
    // プロセスで持つ。UI スレッド専用。
    private var foreground: ApkInstaller? = null

    @VisibleForTesting
    fun resetForTest() {
      foreground = null
      waitingApk = null
    }

    // 検証済みで、前面に戻ったら起動する APK。画面が作り直されても引き継ぐためプロセスで持つ。UI スレッド専用。
    private var waitingApk: File? = null

    // downloadAndInstallApk の結果コード。Rust（commands/update.rs の install_result_to_result）と
    // フロント（installError.ts）のエラーコードに対応する。値を変えるときは両方を同期すること。
    const val RESULT_STARTED = "started"
    const val RESULT_INSTALL_PERMISSION_REQUIRED = "install_permission_required"
    const val RESULT_DOWNLOAD_FAILED = "download_failed"
    const val RESULT_HASH_MISMATCH = "hash_mismatch"
    const val RESULT_INSTALLER_LAUNCH_FAILED = "installer_launch_failed"

    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"
  }
}

// 自己更新の APK のダウンロード先とタイムアウト。
private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
private const val APK_UPDATE_DIR_NAME = "updates"
private const val APK_UPDATE_FILE_NAME = "update.apk"
private const val APK_DOWNLOAD_TIMEOUT_MS = 30000
private val HTTP_OK_RANGE = 200..299

// ダウンロード先の APK ファイル（更新用ディレクトリ配下）。
private fun defaultApkFile(context: Context): File {
  val dir = File(context.getExternalFilesDir(null), APK_UPDATE_DIR_NAME).apply { mkdirs() }
  return File(dir, APK_UPDATE_FILE_NAME)
}

// url の内容を apk へ保存する。HTTP エラー（2xx 以外）は例外にする。
private fun downloadToFile(
  url: String,
  apk: File,
) {
  val conn = (URL(url).openConnection() as HttpURLConnection)
  try {
    conn.connectTimeout = APK_DOWNLOAD_TIMEOUT_MS
    conn.readTimeout = APK_DOWNLOAD_TIMEOUT_MS
    conn.instanceFollowRedirects = true
    if (conn.responseCode !in HTTP_OK_RANGE) {
      throw java.io.IOException("unexpected http status ${conn.responseCode}")
    }
    conn.inputStream.use { input ->
      apk.outputStream().use { output -> input.copyTo(output) }
    }
  } finally {
    conn.disconnect()
  }
}

// ダウンロード済みの APK をパッケージインストーラで開く Intent を作る。
private fun apkInstallIntent(
  context: Context,
  apk: File,
): Intent {
  val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
  return Intent(Intent.ACTION_VIEW).apply {
    setDataAndType(uri, APK_MIME_TYPE)
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
  }
}