package com.natsuyasai.multicolumnx.update

import android.content.Context
import android.content.Intent
import com.natsuyasai.multicolumnx.util.UiThread
import org.junit.Assert.assertFalse
import org.junit.Test
import org.mockito.kotlin.any
import org.mockito.kotlin.mock
import org.mockito.kotlin.never
import org.mockito.kotlin.times
import org.mockito.kotlin.verify

class ApkInstallerTest {
  private class ImmediateUiThread : UiThread {
    override fun runOnUiThread(action: () -> Unit) = action()

    override fun runOnUiThreadSync(action: () -> Unit) = action()
  }

  @Test
  fun downloadAndInstallApk_permissionMissing_opensSettingsAndReturnsFalse() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false })

    val started = installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    assertFalse(started)
    verify(context, times(1)).startActivity(any<Intent>())
  }

  @Test
  fun downloadAndInstallApk_permissionMissing_doesNotStartDownload() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false })

    installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    verify(context, never()).getExternalFilesDir(any())
  }
}