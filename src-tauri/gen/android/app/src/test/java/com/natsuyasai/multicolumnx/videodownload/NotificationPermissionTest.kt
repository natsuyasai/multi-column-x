package com.natsuyasai.multicolumnx.videodownload

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationPermissionTest {
  @Test
  fun `Android13以降で通知が未許可なら許可を求める`() {
    assertTrue(shouldRequestNotificationPermission(sdkInt = 33, granted = false))
    assertTrue(shouldRequestNotificationPermission(sdkInt = 35, granted = false))
  }

  @Test
  fun `Android13以降で通知が許可済みなら許可を求めない`() {
    assertFalse(shouldRequestNotificationPermission(sdkInt = 33, granted = true))
  }

  @Test
  fun `Android12以前は許可の画面が無いので求めない`() {
    assertFalse(shouldRequestNotificationPermission(sdkInt = 32, granted = false))
    assertFalse(shouldRequestNotificationPermission(sdkInt = 24, granted = false))
  }
}