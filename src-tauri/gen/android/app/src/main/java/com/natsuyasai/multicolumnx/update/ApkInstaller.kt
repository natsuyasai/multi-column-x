package com.natsuyasai.multicolumnx.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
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
) {
  // 提供元不明アプリのインストール許可が無ければ設定画面へ誘導し、false を返して呼び出し側（JS）へ
  // 「更新を開始できなかった」ことを伝える（true を返さないと更新ダイアログが「更新中…」のまま残る）。
  // 許可済みなら true を返し、ダウンロードはバックグラウンドスレッドで行い、完了後に UI スレッドで
  // インストーラを起動する。
  fun downloadAndInstallApk(
    url: String,
    expectedSha256: String,
  ): Boolean {
    // Android 8.0+ は「提供元不明アプリのインストール」許可が必要。未許可なら設定へ誘導する。
    if (!canInstallPackages()) {
      openUnknownAppSourcesSettings()
      return false
    }
    Thread {
      try {
        val apk = downloadApk(url)
        if (!ApkHashVerifier.verify(apk, expectedSha256)) {
          Log.e(TAG, "downloadAndInstallApk: sha256 mismatch, aborting install")
          apk.delete()
          return@Thread
        }
        val intent = apkInstallIntent(apk)
        uiThread.runOnUiThread { context.startActivity(intent) }
      } catch (e: Exception) {
        Log.e(TAG, "downloadAndInstallApk failed: ${e.message}")
      }
    }.start()
    return true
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

  // APK を更新用ディレクトリへダウンロードして返す。バックグラウンドスレッドから呼ぶこと。
  private fun downloadApk(url: String): File {
    val dir = File(context.getExternalFilesDir(null), APK_UPDATE_DIR_NAME).apply { mkdirs() }
    val apk = File(dir, APK_UPDATE_FILE_NAME)
    val conn = (URL(url).openConnection() as HttpURLConnection)
    conn.connectTimeout = APK_DOWNLOAD_TIMEOUT_MS
    conn.readTimeout = APK_DOWNLOAD_TIMEOUT_MS
    conn.instanceFollowRedirects = true
    conn.inputStream.use { input ->
      apk.outputStream().use { output -> input.copyTo(output) }
    }
    return apk
  }

  // ダウンロード済みの APK をパッケージインストーラで開く Intent を作る。
  private fun apkInstallIntent(apk: File): Intent {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
    return Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, APK_MIME_TYPE)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"

    // 自己更新の APK のダウンロード先とタイムアウト。
    private const val APK_UPDATE_DIR_NAME = "updates"
    private const val APK_UPDATE_FILE_NAME = "update.apk"
    private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
    private const val APK_DOWNLOAD_TIMEOUT_MS = 30000
  }
}