package com.natsuyasai.multicolumnx.videodownload

import android.app.NotificationManager
import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationSettingsTest {
  @Test
  fun `許可があり、アプリの通知がオンで、通知の種類がオンなら表示できる`() {
    assertTrue(canShowVideoDownloadNotifications(true, NotificationManager.IMPORTANCE_LOW))
  }

  @Test
  fun `許可があり、アプリの通知がオンで、通知の種類が未作成なら表示できる`() {
    assertTrue(canShowVideoDownloadNotifications(true, null))
  }

  @Test
  fun `許可がなくアプリの通知がオフで通知の種類が未作成なら表示できない`() {
    assertFalse(canShowVideoDownloadNotifications(false, null))
  }

  @Test
  fun `許可があってもアプリの通知がオフなら表示できない`() {
    assertFalse(canShowVideoDownloadNotifications(false, NotificationManager.IMPORTANCE_LOW))
  }

  @Test
  fun `許可があってもアプリの通知がオンで通知の種類がオフなら表示できない`() {
    assertFalse(canShowVideoDownloadNotifications(true, NotificationManager.IMPORTANCE_NONE))
  }

  @Test
  fun `Android8以降はこのアプリの通知の設定画面を開く`() {
    for (sdk in listOf(26, 34)) {
      val spec = notificationSettingsIntentSpec(sdk, "com.example.app")
      assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, spec.action)
      assertEquals("com.example.app", spec.extraAppPackage)
      assertNull(spec.dataUri)
    }
  }

  @Test
  fun `Android7には専用の画面が無いのでアプリ情報の画面を開く`() {
    val spec = notificationSettingsIntentSpec(25, "com.example.app")

    assertEquals(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, spec.action)
    assertNull(spec.extraAppPackage)
    assertEquals("package:com.example.app", spec.dataUri)
  }
}