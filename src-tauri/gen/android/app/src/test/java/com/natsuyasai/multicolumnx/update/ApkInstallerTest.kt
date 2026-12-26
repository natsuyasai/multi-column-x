package com.natsuyasai.multicolumnx.update

import android.content.Context
import android.content.Intent
import com.natsuyasai.multicolumnx.util.UiThread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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
    launchInstaller: (File) -> Unit = {},
    isInForeground: () -> Boolean = { true },
    download: (String, File) -> Unit,
  ) = ApkInstaller(
    context,
    ImmediateUiThread(),
    canInstallPackages = { true },
    apkFile = { apk },
    download = download,
    launchInstaller = launchInstaller,
    isInForeground = isInForeground,
  )

  @Test
  fun downloadAndInstallApk_permissionMissing_opensSettingsAndReturnsPermissionRequired() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false }, isInForeground = { true })

    val result = installer.downloadAndInstallApk("https://example.com/app.apk", "0".repeat(64))

    assertEquals(ApkInstaller.RESULT_INSTALL_PERMISSION_REQUIRED, result)
    verify(context, times(1)).startActivity(any<Intent>())
  }

  @Test
  fun downloadAndInstallApk_permissionMissing_doesNotStartDownload() {
    val context = mock<Context>()
    val installer = ApkInstaller(context, ImmediateUiThread(), canInstallPackages = { false }, isInForeground = { true })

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

  private val sha256OfNew = "11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437"

  @Test
  fun `背面にいる間はインストーラを起動せず前面に戻ったときに一度だけ起動する`() {
    val apk = tempFolder.newFile("update.apk")
    val launched = mutableListOf<File>()
    var foreground = false
    val installer = installer(mock<Context>(), apk, { launched.add(it) }, { foreground }) { _, file -> file.writeText("new") }

    assertEquals(ApkInstaller.RESULT_STARTED, installer.downloadAndInstallApk("https://example.com/app.apk", sha256OfNew))
    assertEquals(emptyList<File>(), launched)
    assertTrue(apk.exists())

    foreground = true
    installer.onForeground()
    installer.onForeground()
    assertEquals(listOf(apk), launched)
  }

  @Test
  fun `前面にいればすぐにインストーラを起動する`() {
    val apk = tempFolder.newFile("update.apk")
    val launched = mutableListOf<File>()
    val installer = installer(mock<Context>(), apk, { launched.add(it) }) { _, file -> file.writeText("new") }

    assertEquals(ApkInstaller.RESULT_STARTED, installer.downloadAndInstallApk("https://example.com/app.apk", sha256OfNew))
    assertEquals(listOf(apk), launched)
    installer.onForeground()
    assertEquals(1, launched.size)
  }

  @Test
  fun `インストーラを起動できなければ失敗を返してAPKを消す`() {
    val apk = tempFolder.newFile("update.apk")
    val installer = installer(mock<Context>(), apk, { throw IllegalStateException("x") }) { _, file -> file.writeText("new") }

    assertEquals(
      ApkInstaller.RESULT_INSTALLER_LAUNCH_FAILED,
      installer.downloadAndInstallApk("https://example.com/app.apk", sha256OfNew),
    )
    assertFalse(apk.exists())
  }
}