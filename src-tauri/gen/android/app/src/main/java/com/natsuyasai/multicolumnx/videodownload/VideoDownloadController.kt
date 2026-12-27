package com.natsuyasai.multicolumnx.videodownload

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Log
import androidx.activity.result.ActivityResultCaller
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.util.UiThread
import java.io.File
import java.io.IOException

/**
 * 動画ダウンロード（Android）の画面側の処理。通知の許可・保存先の選択・保存先への書き込み・保存先の削除と、
 * Foreground Service・完了/失敗の通知を担う。順序の制御は Rust 側が行い、ここは 1 つずつの操作を行って
 * 結果を requestId 付きで AppBridge.onVideoDownloadReply で返す。
 *
 * [caller] の registerForActivityResult は Activity の生成完了前（onCreate 前）に呼ぶ必要があるため、
 * このクラスは Activity のプロパティ初期化子で生成すること。
 *
 * @param isAlive 画面が破棄・終了に向かっていないか（ダイアログを起動できるかの判定に使う）
 */
class VideoDownloadController(
  private val context: Context,
  caller: ActivityResultCaller,
  private val uiThread: UiThread,
  isAlive: () -> Boolean,
) {
  // 結果待ちの要求は、許可用・保存先用に 1 件ずつ（Rust 側が直列にして送ってくる）。UI スレッドからのみ操作する。
  private val permissionRequest = PendingVideoRequest(::reply, isAlive)
  private val destinationRequest = PendingVideoRequest(::reply, isAlive)

  private val destinationDeleter =
    DestinationDeleter(
      isEmpty = { uri -> isEmptyDocument(Uri.parse(uri)) },
      delete = { uri -> DocumentsContract.deleteDocument(context.contentResolver, Uri.parse(uri)) },
      release = { uri -> releaseDestination(Uri.parse(uri)) },
      onFailure = { e -> Log.w(TAG, "failed to delete destination: ${e?.javaClass?.simpleName ?: "not supported"}") },
    )

  // 通知の許可（Android 13 以降）の画面。拒否・許可のどちらでも Rust には同じ結果を返す。
  private val permissionLauncher: ActivityResultLauncher<String> =
    caller.registerForActivityResult(ActivityResultContracts.RequestPermission()) {
      permissionRequest.complete(STATUS_PERMISSION, "")
    }

  // SAF の「名前を付けて保存」。保存先は 1 回に 1 つ選ぶ。
  private val createDocumentLauncher: ActivityResultLauncher<String> =
    caller.registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
      if (uri == null) {
        // キャンセルはエラー扱いにしない。待っている要求が無くても何もしない。
        destinationRequest.complete(STATUS_CANCELLED, "")
      } else if (!acceptDestination(uri)) {
        // 画面の作り直しなどで結果を受ける要求が無い。作られた空の文書が残らないよう削除する。
        deleteDestination(uri.toString())
      }
    }

  // 選ばれた保存先を要求へ返す。返す前に永続的な権限を取る（結果で得た一時的な権限は画面の破棄で失効し、
  // ダウンロード中に画面が作り直されると書き込みも削除もできなくなるため）。待っている要求が無ければ false。
  private fun acceptDestination(uri: Uri): Boolean {
    try {
      context.contentResolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
      )
    } catch (e: Exception) {
      // 永続化に対応しない保存先。一時的な権限のまま続ける。
      Log.w(TAG, "takePersistableUriPermission failed: ${e.javaClass.simpleName}")
    }
    return destinationRequest.complete(STATUS_PICKED, uri.toString())
  }

  // 使い終わった保存先の永続的な権限を解放する（上限があるため必ず解放する）。取っていなくても例外は捕捉する。
  private fun releaseDestination(uri: Uri) {
    context.contentResolver.releasePersistableUriPermission(
      uri,
      Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
    )
  }

  // 通知の許可が必要なら許可の画面を出す。不要ならすぐ結果を返す。
  // JNI スレッドから呼ばれるため、ActivityResultLauncher.launch は UI スレッドで実行する。
  fun requestNotificationPermission(requestId: Long) {
    uiThread.runOnUiThread {
      val granted =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
          PackageManager.PERMISSION_GRANTED
      if (shouldRequestNotificationPermission(Build.VERSION.SDK_INT, granted)) {
        permissionRequest.begin(requestId, STATUS_PERMISSION) {
          permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
      } else {
        reply(requestId, STATUS_PERMISSION, "")
      }
    }
  }

  // 保存先を 1 つ選んでもらう。JNI スレッドから呼ばれるため、launch は UI スレッドで実行する。
  fun pickDestination(
    requestId: Long,
    fileName: String,
  ) {
    uiThread.runOnUiThread {
      destinationRequest.begin(requestId, STATUS_ERROR) { createDocumentLauncher.launch(fileName) }
    }
  }

  // 一時ファイルを保存先へ書き込む。大きいファイルでも画面を止めないよう UI スレッドでは行わない。
  fun writeToDestination(
    requestId: Long,
    tempPath: String,
    uri: String,
  ) {
    Thread {
      try {
        val destination = Uri.parse(uri)
        destinationDeleter.beforeWrite(uri)
        // "wt" で切り詰める（省略時の "w" は、上書きした元のファイルの末尾が残ることがある）
        val output =
          context.contentResolver.openOutputStream(destination, "wt")
            ?: throw IOException("failed to open output stream")
        output.use { out -> File(tempPath).inputStream().use { input -> input.copyTo(out) } }
        destinationDeleter.afterWrite(uri)
        val name = displayName(destination)
        // 書き込みに失敗したときは、Rust が続けて削除を依頼するので、解放はその削除の後に行う。
        try {
          releaseDestination(destination)
        } catch (e: Exception) {
          Log.w(TAG, "releasePersistableUriPermission failed: ${e.javaClass.simpleName}")
        }
        reply(requestId, STATUS_WRITTEN, name)
      } catch (e: Exception) {
        // 保存先の URI がメッセージに含まれうるため、例外の種類だけを記録する。
        Log.e(TAG, "writeToDestination failed: ${e.javaClass.simpleName}")
        reply(requestId, STATUS_ERROR, e.javaClass.simpleName)
      }
    }.start()
  }

  // 保存に失敗・中断したとき、作られた保存先の文書を削除する（既存のファイルは消さない）。
  fun deleteDestination(uri: String) {
    Thread { destinationDeleter.delete(uri) }.start()
  }

  // 画面の破棄。結果を待っている要求へ aborted を返し、Rust の待機を解放する。
  fun onDestroy() {
    uiThread.runOnUiThread {
      permissionRequest.destroy()
      destinationRequest.destroy()
    }
  }

  // 保存先の文書が空か。大きさが分からない保存先では空とみなさない（既存のファイルを消さないため）。
  private fun isEmptyDocument(uri: Uri): Boolean {
    val size =
      context.contentResolver
        .query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
        ?.use { cursor -> if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null }
        ?: context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize }
    return size == 0L
  }

  // 保存先の文書の表示名（保存した名前）。取れなければ空文字を返し、Rust が提案した名前で補う。
  private fun displayName(uri: Uri): String =
    try {
      context.contentResolver
        .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
        .orEmpty()
    } catch (e: Exception) {
      ""
    }

  // 動画ダウンロードの通知を表示できるか。許可の有無・アプリの通知・「動画ダウンロード」の通知の種類を見る。
  // 状態を確認できないときは例外のまま投げる（Rust 側が失敗として扱い、誤って「オフ」と案内しないため）。
  fun canShowNotifications(): Boolean {
    val enabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
    val importance =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.getSystemService(NotificationManager::class.java)?.getNotificationChannel(VIDEO_DOWNLOAD_CHANNEL_ID)?.importance
      } else {
        null
      }
    return canShowVideoDownloadNotifications(enabled, importance)
  }

  // このアプリの通知の設定画面を開く。開けたら true。JNI スレッドから直接呼ぶ（結果を返すため UI スレッドへ投げない）。
  fun openNotificationSettings(): Boolean {
    val spec = notificationSettingsIntentSpec(Build.VERSION.SDK_INT, context.packageName)
    val intent = Intent(spec.action)
    spec.extraAppPackage?.let { intent.putExtra(Settings.EXTRA_APP_PACKAGE, it) }
    spec.dataUri?.let { intent.data = Uri.parse(it) }
    return try {
      context.startActivity(intent)
      true
    } catch (e: Exception) {
      Log.w(TAG, "openNotificationSettings failed: ${e.javaClass.simpleName}")
      false
    }
  }

  // 動画ダウンロード（Android）の Foreground Service を起動する。
  // アプリがバックグラウンドに回ってもOSにプロセスをkillされにくくするため、
  // ダウンロード開始時に Rust 側から呼ぶ。前回の完了・失敗の通知はここで消す。
  fun notifyStarted() {
    startVideoDownloadNotification(
      clearResultNotifications = { cancelVideoDownloadResultNotifications(context) },
      startService = { ContextCompat.startForegroundService(context, videoDownloadIntent(VideoDownloadForegroundService.ACTION_START)) },
      onError = ::logServiceError,
    )
  }

  // 動画ダウンロードの進捗を通知に反映する。total が不明な場合は 0 以下を渡すこと
  // （VideoDownloadForegroundService 側で indeterminate 表示に切り替える）。
  fun notifyProgress(
    fileIndex: Int,
    fileCount: Int,
    current: Long,
    total: Long,
  ) {
    val intent =
      videoDownloadIntent(VideoDownloadForegroundService.ACTION_UPDATE)
        .putExtra(VideoDownloadForegroundService.EXTRA_FILE_INDEX, fileIndex)
        .putExtra(VideoDownloadForegroundService.EXTRA_FILE_COUNT, fileCount)
        .putExtra(VideoDownloadForegroundService.EXTRA_CURRENT, current)
        .putExtra(VideoDownloadForegroundService.EXTRA_TOTAL, total)
    tryStartVideoDownloadService({ context.startService(intent) }, ::logServiceError)
  }

  // 動画ダウンロードの Foreground Service を終了し、進捗の通知を取り下げる。
  // 順番待ちも含めてダウンロードがすべて終わったときに、Rust 側から 1 回だけ呼ばれる。
  fun notifyFinished() {
    val intent = videoDownloadIntent(VideoDownloadForegroundService.ACTION_FINISH)
    tryStartVideoDownloadService({ context.startService(intent) }, ::logServiceError)
    // サービスを起動できなかった場合に進捗の通知が残らないよう、念のため直接取り下げる。
    cancelVideoDownloadProgressNotification(context)
  }

  // 動画の保存がすべて終わったことを通知する。保存したファイル名は ", " 区切りで渡される。
  // JNI スレッドから呼ばれる（NotificationManagerCompat.notify はスレッドを問わない）。
  fun notifyCompleted(names: String) {
    showVideoDownloadCompletedNotification(context, names)
  }

  // 動画ダウンロードの失敗を通知する。Rust 側で失敗したとき、notifyFinished の前に呼ぶ。
  fun notifyFailed() {
    showVideoDownloadFailureNotification(context)
  }

  private fun reply(
    requestId: Long,
    status: String,
    detail: String,
  ) {
    AppBridge.onVideoDownloadReply(requestId, status, detail)
  }

  private fun logServiceError(e: Exception) {
    // 背面からのサービス起動の制限など。通知が出ないだけでダウンロードは続ける。
    Log.w(TAG, "video download service: ${e.javaClass.simpleName}")
  }

  private fun videoDownloadIntent(action: String): Intent = Intent(context, VideoDownloadForegroundService::class.java).setAction(action)

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"

    const val STATUS_PERMISSION = "permission"
    const val STATUS_PICKED = "picked"
    const val STATUS_CANCELLED = "cancelled"
    const val STATUS_WRITTEN = "written"
    const val STATUS_ERROR = "error"
  }
}