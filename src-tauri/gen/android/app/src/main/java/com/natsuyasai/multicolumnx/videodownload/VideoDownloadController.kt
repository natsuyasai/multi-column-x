package com.natsuyasai.multicolumnx.videodownload

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.activity.result.ActivityResultCaller
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.natsuyasai.multicolumnx.util.UiThread
import java.io.File
import java.io.IOException

/**
 * 動画ダウンロード（Android）の画面側の処理。Rust が一時ファイルへ保存した動画/音声を SAF の保存ダイアログで
 * ユーザーが選んだ場所へコピーし、Foreground Service と失敗通知を操作する。
 *
 * [caller] の registerForActivityResult は Activity の生成完了前（onCreate 前）に呼ぶ必要があるため、
 * このクラスは Activity のプロパティ初期化子で生成すること。
 */
class VideoDownloadController(
  private val context: Context,
  caller: ActivityResultCaller,
  private val uiThread: UiThread,
) {
  // saveDownloadedVideo の保存要求を要求順に 1 件ずつ SAF 保存ダイアログへ流すキュー。
  // HLS の動画は映像と音声の要求が続けて届くため、1 件だけ保持すると後の要求が前を上書きしてしまう。
  // UI スレッドからのみアクセスする。saveVideoLauncher はラムダ内で遅延参照する。
  private val videoSaveQueue: VideoSaveQueue<Uri> =
    VideoSaveQueue(
      launch = { fileName -> saveVideoLauncher.launch(fileName) },
      write = { uri, tempPath ->
        val output =
          context.contentResolver.openOutputStream(uri)
            ?: throw IOException("failed to open output stream for $uri")
        output.use { out -> File(tempPath).inputStream().use { input -> input.copyTo(out) } }
      },
      delete = { tempPath -> File(tempPath).delete() },
      onError = { message, e -> Log.e(TAG, "saveDownloadedVideo: $message: ${e.message}") },
    )

  // SAF（Storage Access Framework）の「名前を付けて保存」ダイアログ。
  // ダウンロードした動画/音声の一時ファイルをユーザーが選んだ場所へコピーする。
  private val saveVideoLauncher: ActivityResultLauncher<String> =
    caller.registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
      // uri == null はユーザーがキャンセルした場合。エラー扱いにしない。
      videoSaveQueue.onResult(uri)
    }

  // Rust 側で HTTP ダウンロード済みの一時ファイル（tempPath）を、SAF の保存ダイアログで
  // ユーザーが選んだ場所へコピーする。動画ダウンロード機能（Android）で使う。
  // JNI スレッドから呼ばれるため、ActivityResultLauncher.launch は UI スレッドで実行する。
  fun saveDownloadedVideo(
    tempPath: String,
    suggestedFileName: String,
  ) {
    uiThread.runOnUiThread {
      if (!File(tempPath).exists()) {
        Log.e(TAG, "saveDownloadedVideo: temp file not found: $tempPath")
        return@runOnUiThread
      }
      videoSaveQueue.enqueue(VideoSaveQueue.Request(tempPath, suggestedFileName))
    }
  }

  // 動画ダウンロード（Android）の Foreground Service を起動する。
  // アプリがバックグラウンドに回ってもOSにプロセスをkillされにくくするため、
  // ダウンロード開始時に Rust 側から呼ぶ。
  fun notifyStarted() {
    val intent = videoDownloadIntent(VideoDownloadForegroundService.ACTION_START)
    ContextCompat.startForegroundService(context, intent)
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
    context.startService(intent)
  }

  // 動画ダウンロードの Foreground Service を終了する（成功/失敗いずれでも呼ぶ）。
  fun notifyFinished() {
    val intent = videoDownloadIntent(VideoDownloadForegroundService.ACTION_FINISH)
    context.startService(intent)
  }

  // 動画ダウンロードの失敗を通知する。Rust 側で失敗したとき、notifyFinished の前に呼ぶ。
  // JNI スレッドから呼ばれる（NotificationManagerCompat.notify はスレッドを問わない）。
  fun notifyFailed() {
    showVideoDownloadFailureNotification(context)
  }

  private fun videoDownloadIntent(action: String): Intent = Intent(context, VideoDownloadForegroundService::class.java).setAction(action)

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"
  }
}