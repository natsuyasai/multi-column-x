package com.natsuyasai.multicolumnx.videodownload

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.natsuyasai.multicolumnx.MainActivity
import com.natsuyasai.multicolumnx.R
import java.util.concurrent.atomic.AtomicInteger

// 動画ダウンロード（Android）の通知まわりの共通定義。
// 進捗の通知（Foreground Service）と完了・失敗の通知で同じチャンネルを使う。

internal const val VIDEO_DOWNLOAD_CHANNEL_ID = "video_download"
internal const val VIDEO_DOWNLOAD_PROGRESS_NOTIFICATION_ID = 1001

// 完了・失敗の通知は動画ごとに 1 件出し、共通の tag で後から一括して消せるようにする。
// 進捗の通知と別の ID にする（stopForeground(REMOVE) と同じ ID の notify が競合して消えるのを防ぐ）。
internal const val VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG = "video_download_result"
private const val VIDEO_DOWNLOAD_RESULT_FIRST_NOTIFICATION_ID = 2000
private val nextResultNotificationId = AtomicInteger(VIDEO_DOWNLOAD_RESULT_FIRST_NOTIFICATION_ID)

// 進捗の通知の表示方針（JVM 単体テストで検証できるよう Android API から切り離した値）。
internal data class VideoDownloadProgressNotificationSpec(
  val ongoing: Boolean,
  val onlyAlertOnce: Boolean,
  val foregroundServiceBehavior: Int,
)

// 端末による表示の遅延（Android 12 以降は数秒待たされることがある）を受けないよう、すぐ表示する指定にする。
internal fun videoDownloadProgressNotificationSpec(): VideoDownloadProgressNotificationSpec =
  VideoDownloadProgressNotificationSpec(
    ongoing = true,
    onlyAlertOnce = true,
    foregroundServiceBehavior = NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE,
  )

// 完了・失敗の通知の表示方針（同上）。音や画面上部のポップアップは出さず、スワイプで消せる。
internal data class VideoDownloadResultNotificationSpec(
  val tag: String,
  val smallIcon: Int,
  val ongoing: Boolean,
  val autoCancel: Boolean,
  val priority: Int,
)

internal fun videoDownloadCompletedNotificationSpec(): VideoDownloadResultNotificationSpec =
  VideoDownloadResultNotificationSpec(
    tag = VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG,
    smallIcon = android.R.drawable.stat_sys_download_done,
    ongoing = false,
    autoCancel = true,
    priority = NotificationCompat.PRIORITY_LOW,
  )

internal fun videoDownloadFailureNotificationSpec(): VideoDownloadResultNotificationSpec =
  VideoDownloadResultNotificationSpec(
    tag = VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG,
    smallIcon = android.R.drawable.stat_notify_error,
    ongoing = false,
    autoCancel = true,
    priority = NotificationCompat.PRIORITY_LOW,
  )

// 表示中の通知（tag, id）のうち、完了・失敗の通知の id を返す。
internal fun resultNotificationIds(active: List<Pair<String?, Int>>): List<Int> =
  active.filter { (tag, _) -> tag == VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG }.map { (_, id) -> id }

// Android O 以降のみ通知チャンネル作成が必要。既存チャンネルがあれば再作成しない。
internal fun ensureVideoDownloadNotificationChannel(context: Context) {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
  val manager = context.getSystemService(NotificationManager::class.java)
  if (manager.getNotificationChannel(VIDEO_DOWNLOAD_CHANNEL_ID) != null) return
  val channel =
    NotificationChannel(
      VIDEO_DOWNLOAD_CHANNEL_ID,
      context.getString(R.string.video_download_channel_name),
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      description = context.getString(R.string.video_download_channel_description)
      setShowBadge(false)
    }
  manager.createNotificationChannel(channel)
}

// 通知タップ時、既存タスクを前面に戻すだけ（新規タスクは積まない）。
// MainActivity が singleTask のため、この Intent で新規画面遷移は発生しない。
internal fun buildVideoDownloadContentIntent(context: Context): PendingIntent {
  val intent =
    Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NEW_TASK
    }
  val flags =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
  return PendingIntent.getActivity(context, 0, intent, flags)
}

// 完了の通知を出す。本文は保存したファイル名。通知を表示できない場合（許可なし）は何も出ない。
internal fun showVideoDownloadCompletedNotification(
  context: Context,
  names: String,
) {
  showResultNotification(
    context,
    videoDownloadCompletedNotificationSpec(),
    context.getString(R.string.video_download_completed_title),
    names,
  )
}

// 失敗の通知を出す。通知を表示できない場合（許可なし）は何も出ない（既存の割り切りに合わせる）。
internal fun showVideoDownloadFailureNotification(context: Context) {
  showResultNotification(
    context,
    videoDownloadFailureNotificationSpec(),
    context.getString(R.string.video_download_failed_title),
    context.getString(R.string.video_download_failed_text),
  )
}

private fun showResultNotification(
  context: Context,
  spec: VideoDownloadResultNotificationSpec,
  title: String,
  text: String,
) {
  ensureVideoDownloadNotificationChannel(context)
  val notification =
    NotificationCompat
      .Builder(context, VIDEO_DOWNLOAD_CHANNEL_ID)
      .setSmallIcon(spec.smallIcon)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(spec.ongoing)
      .setAutoCancel(spec.autoCancel)
      .setContentIntent(buildVideoDownloadContentIntent(context))
      .setPriority(spec.priority)
      .build()
  try {
    NotificationManagerCompat.from(context).notify(spec.tag, nextResultNotificationId.getAndIncrement(), notification)
  } catch (e: SecurityException) {
    // 通知の権限が無い端末では表示しない（ダウンロードの結果自体は保存先とログに残る）。
  }
}

// 前回までの完了・失敗の通知を消す。表示中の通知を tag で絞るため、アプリのプロセスが作り直された後のものも消せる。
internal fun cancelVideoDownloadResultNotifications(context: Context) {
  val manager = context.getSystemService(NotificationManager::class.java) ?: return
  val active =
    try {
      manager.activeNotifications.map { it.tag to it.id }
    } catch (e: RuntimeException) {
      return
    }
  for (id in resultNotificationIds(active)) {
    manager.cancel(VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG, id)
  }
}

// 進捗の通知を取り下げる（サービスの停止が間に合わなかった場合の念のための後始末）。
internal fun cancelVideoDownloadProgressNotification(context: Context) {
  NotificationManagerCompat.from(context).cancel(VIDEO_DOWNLOAD_PROGRESS_NOTIFICATION_ID)
}

// 進捗のサービスの起動・操作は、背面からの起動制限などで例外になることがある。
// ダウンロード自体は続けたいので、通知を出せないだけにとどめる。
internal fun tryStartVideoDownloadService(
  start: () -> Unit,
  onError: (Exception) -> Unit,
) {
  try {
    start()
  } catch (e: Exception) {
    onError(e)
  }
}

// ダウンロードの開始。前回の完了・失敗の通知を先に消してから、進捗のサービスを起動する。
internal fun startVideoDownloadNotification(
  clearResultNotifications: () -> Unit,
  startService: () -> Unit,
  onError: (Exception) -> Unit,
) {
  clearResultNotifications()
  tryStartVideoDownloadService(startService, onError)
}