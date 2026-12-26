package com.natsuyasai.multicolumnx.update

import android.content.Context
import android.content.Intent
import com.natsuyasai.multicolumnx.util.UiThread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.mockito.kotlin.any
import org.mockito.kotlin.mock
import org.mockito.kotlin.never
import org.mockito.kotlin.times
import org.mockito.kotlin.verify
import java.io.File
import java.io.IOException

class ApkInstallerTest {
  private class ImmediateUiThread : UiThread {
    override fun runOnUiThread(action: () -> Unit) = action()

    override fun runOnUiThreadSync(
      cancelOnTimeout: Boolean,
      action: () -> Unit,
    ) = action()
  }

  @get:Rule
  val tempFolder = TemporaryFolder()

  private fun installer(
    context: Context,
    apk: File,
    download: (String, File) -> Unit,
  ) = ApkInstaller(
    context,
    ImmediateUiThread(),
    canInstallPackages = { true },
    apkFile = { apk },
    download = download,
  )

  @Test
  fun downloadAndInstallApk_permissionMissing_opensSettingsAndReturnsPermissionRequired() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false })

    val result = installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    assertEquals(ApkInstaller.RESULT_INSTALL_PERMISSION_REQUIRED, result)
    verify(context, times(1)).startActivity(any<Intent>())
  }

  @Test
  fun downloadAndInstallApk_permissionMissing_doesNotStartDownload() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false })

    installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    verify(context, never()).getExternalFilesDir(any())
  }

  @Test
  fun downloadAndInstallApk_downloadFails_returnsDownloadFailedAndDeletesPartialFile() {
    val apk = tempFolder.newFile("update.apk")
    val installer =
      installer(mock<Context>(), apk) { _, file ->
        file.writeText("partial")
        throw IOException("connection reset")
      }

    val result = installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    assertEquals(ApkInstaller.RESULT_DOWNLOAD_FAILED, result)
    assertFalse(apk.exists())
  }

  @Test
  fun downloadAndInstallApk_hashMismatch_returnsHashMismatchAndDeletesFileWithoutStartingInstaller() {
    val apk = tempFolder.newFile("update.apk")
    val context = mock<Context>()
    val installer = installer(context, apk) { _, file -> file.writeText("tampered") }

    val result = installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    assertEquals(ApkInstaller.RESULT_HASH_MISMATCH, result)
    assertFalse(apk.exists())
    verify(context, never()).startActivity(any<Intent>())
  }
}