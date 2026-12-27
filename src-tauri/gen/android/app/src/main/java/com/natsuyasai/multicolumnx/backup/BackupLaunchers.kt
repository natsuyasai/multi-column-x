package com.natsuyasai.multicolumnx.backup

import android.content.Context
import android.util.Log
import androidx.activity.result.ActivityResultCaller
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.util.UiThread
import java.io.File

/**
 * バックアップのエクスポート/読込で使う SAF ダイアログの起動と、その結果の処理。
 * 結果は AppBridge.onBackupFileResult で Rust へ通知する。
 *
 * [caller] の registerForActivityResult は Activity の生成完了前（onCreate 前）に呼ぶ必要があるため、
 * このクラスは Activity のプロパティ初期化子で生成すること（[context] の contentResolver は初期化子では使えないため、
 * ダイアログの結果を処理するときに参照する）。
 *
 * @param isAlive 画面が破棄・終了に向かっていないか（BackupRequestStarter が起動可否の判定に使う）
 */
class BackupLaunchers(
  caller: ActivityResultCaller,
  private val context: Context,
  isAlive: () -> Boolean,
  private val uiThread: UiThread,
) {
  // バックアップのエクスポート（SAF「名前を付けて保存」）で、コピー元となる一時ファイルのパス。
  // UI スレッドからのみアクセスする。
  private var pendingBackupExportTempPath: String? = null

  // バックアップの読込（SAF「ファイルを開く」）で、選択結果のコピー先パスと上限バイト数。
  // UI スレッドからのみアクセスする。
  private var pendingBackupImportDestPath: String? = null
  private var pendingBackupImportMaxBytes: Long = 0L

  // 画面の作り直しと重なってランチャーを開けないときに、保留を戻して Rust へ中断を通知する。
  // 通知はここで 1 回だけ行い、起動に成功した後の通知は各ランチャーのコールバックだけが担う。
  private val backupRequestStarter =
    BackupRequestStarter(
      isAlive = isAlive,
      notify = { status, detail -> AppBridge.onBackupFileResult(status, detail) },
      onError = { message, e -> Log.e(TAG, message, e) },
    )

  // バックアップのエクスポート先を選ぶ SAF ダイアログ。
  private val backupExportLauncher: ActivityResultLauncher<String> =
    caller.registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
      val tempPath = pendingBackupExportTempPath
      pendingBackupExportTempPath = null
      if (tempPath == null) {
        // Activity の再生成などで要求が失われた場合も、Rust の待受を解放する。
        AppBridge.onBackupFileResult("error", "request lost")
        return@registerForActivityResult
      }
      if (uri == null) {
        // キャンセルはエラー扱いにしない。
        AppBridge.onBackupFileResult("cancelled", "")
        return@registerForActivityResult
      }
      Thread {
        try {
          // "wt" で切り詰める（省略時の "w" は、上書きした元のファイルの末尾が残ることがある）
          context.contentResolver.openOutputStream(uri, "wt")?.use { output ->
            File(tempPath).inputStream().use { input -> input.copyTo(output) }
          } ?: throw IllegalStateException("failed to open output stream")
          AppBridge.onBackupFileResult("saved", "")
        } catch (e: Exception) {
          Log.e(TAG, "backupExport: failed to copy to $uri: ${e.message}")
          AppBridge.onBackupFileResult("error", e.message ?: "export failed")
        }
      }.start()
    }

  // バックアップファイルを選ぶ SAF ダイアログ。選択結果は上限付きで一時ファイルへコピーする。
  private val backupImportLauncher: ActivityResultLauncher<Array<String>> =
    caller.registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
      val destPath = pendingBackupImportDestPath
      val maxBytes = pendingBackupImportMaxBytes
      pendingBackupImportDestPath = null
      if (destPath == null) {
        AppBridge.onBackupFileResult("error", "request lost")
        return@registerForActivityResult
      }
      if (uri == null) {
        AppBridge.onBackupFileResult("cancelled", "")
        return@registerForActivityResult
      }
      Thread {
        try {
          val withinLimit =
            context.contentResolver.openInputStream(uri)?.use { input ->
              File(destPath).outputStream().use { output -> copyWithLimit(input, output, maxBytes) }
            } ?: throw IllegalStateException("failed to open input stream")
          if (withinLimit) {
            AppBridge.onBackupFileResult("picked", "")
          } else {
            File(destPath).delete()
            AppBridge.onBackupFileResult("tooLarge", "")
          }
        } catch (e: Exception) {
          Log.e(TAG, "backupImport: failed to copy from $uri: ${e.message}")
          File(destPath).delete()
          AppBridge.onBackupFileResult("error", e.message ?: "import failed")
        }
      }.start()
    }

  // バックアップのエクスポート: Rust が書いた一時ファイルを、SAF で選んだ場所へコピーする。
  // 結果は AppBridge.onBackupFileResult で Rust へ通知する。
  // JNI スレッドから呼ばれるため、ActivityResultLauncher.launch は UI スレッドで実行する。
  fun startBackupExport(
    tempPath: String,
    suggestedFileName: String,
  ) {
    uiThread.runOnUiThread {
      if (!File(tempPath).exists()) {
        Log.e(TAG, "startBackupExport: temp file not found: $tempPath")
        AppBridge.onBackupFileResult("error", "temp file not found")
        return@runOnUiThread
      }
      backupRequestStarter.start(
        setPending = { pendingBackupExportTempPath = tempPath },
        clearPending = { pendingBackupExportTempPath = null },
        launch = { backupExportLauncher.launch(suggestedFileName) },
      )
    }
  }

  // バックアップの読込: SAF で選んだファイルを maxBytes を超えた時点で打ち切りながら destPath へコピーする。
  // 結果は AppBridge.onBackupFileResult で Rust へ通知する。
  fun startBackupImport(
    destPath: String,
    maxBytes: Long,
  ) {
    uiThread.runOnUiThread {
      backupRequestStarter.start(
        setPending = {
          pendingBackupImportDestPath = destPath
          pendingBackupImportMaxBytes = maxBytes
        },
        clearPending = {
          pendingBackupImportDestPath = null
          pendingBackupImportMaxBytes = 0L
        },
        launch = { backupImportLauncher.launch(arrayOf("*/*")) },
      )
    }
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"
  }
}