package com.natsuyasai.multicolumnx.videodownload

import androidx.core.app.NotificationCompat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoDownloadNotificationsTest {
  @Test
  fun `進捗の通知は端末による表示の遅延を受けない指定で出される`() {
    val spec = videoDownloadProgressNotificationSpec()

    assertEquals(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE, spec.foregroundServiceBehavior)
    // 進行中の通知なので消せず、更新のたびに音を鳴らさない。
    assertTrue(spec.ongoing)
    assertTrue(spec.onlyAlertOnce)
  }

  @Test
  fun `完了の通知はスワイプで消せタップで消え音を出さない`() {
    val spec = videoDownloadCompletedNotificationSpec()

    assertEquals(android.R.drawable.stat_sys_download_done, spec.smallIcon)
    assertFalse(spec.ongoing)
    assertTrue(spec.autoCancel)
    assertEquals(NotificationCompat.PRIORITY_LOW, spec.priority)
  }

  @Test
  fun `失敗の通知はスワイプで消せタップで消え音を出さない`() {
    val spec = videoDownloadFailureNotificationSpec()

    assertEquals(android.R.drawable.stat_notify_error, spec.smallIcon)
    assertFalse(spec.ongoing)
    assertTrue(spec.autoCancel)
    assertEquals(NotificationCompat.PRIORITY_LOW, spec.priority)
  }

  @Test
  fun `完了と失敗の通知は同じtagを使い一括して消せる`() {
    assertEquals(videoDownloadCompletedNotificationSpec().tag, videoDownloadFailureNotificationSpec().tag)
    assertEquals(VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG, videoDownloadCompletedNotificationSpec().tag)
  }

  @Test
  fun `完了と失敗の通知のtagは進捗の通知と区別できる`() {
    // 進捗の通知は tag なしの固定 ID。tag で絞って消すときに進捗の通知を巻き込まない。
    val active =
      listOf<Pair<String?, Int>>(
        null to VIDEO_DOWNLOAD_PROGRESS_NOTIFICATION_ID,
        VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG to 2000,
        "other" to 2001,
        VIDEO_DOWNLOAD_RESULT_NOTIFICATION_TAG to 2002,
      )

    assertEquals(listOf(2000, 2002), resultNotificationIds(active))
    assertNotEquals(VIDEO_DOWNLOAD_PROGRESS_NOTIFICATION_ID, 2000)
  }

  @Test
  fun `完了や失敗の通知が無ければ消す対象も無い`() {
    assertEquals(emptyList<Int>(), resultNotificationIds(emptyList()))
  }

  @Test
  fun `開始すると前回の完了と失敗の通知を消してから進捗のサービスを起動する`() {
    val calls = mutableListOf<String>()

    startVideoDownloadNotification(
      clearResultNotifications = { calls.add("clear") },
      startService = { calls.add("start") },
      onError = { calls.add("error") },
    )

    assertEquals(listOf("clear", "start"), calls)
  }

  @Test
  fun `サービスを起動できなくても例外を投げず前回の通知は消す`() {
    val calls = mutableListOf<String>()

    startVideoDownloadNotification(
      clearResultNotifications = { calls.add("clear") },
      startService = { throw IllegalStateException("background start not allowed") },
      onError = { calls.add("error:${it.javaClass.simpleName}") },
    )

    assertEquals(listOf("clear", "error:IllegalStateException"), calls)
  }

  @Test
  fun `進捗の更新でサービスを起動できなくても例外を投げない`() {
    var reported: Exception? = null

    tryStartVideoDownloadService(
      start = { throw SecurityException("denied") },
      onError = { reported = it },
    )

    assertTrue(reported is SecurityException)
  }
}