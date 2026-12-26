package com.natsuyasai.multicolumnx.account

import com.natsuyasai.multicolumnx.SourceText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** 端末にログイン状態が残っているアカウントの、起動時の控え。 */
class StoredAccountsTest {
  @get:Rule
  val folder = TemporaryFolder()

  @Test
  fun `プロファイルと保存済みのCookieの両方からアカウントを集める`() {
    File(folder.root, "accounts/account-b").mkdirs()
    File(folder.root, "accounts/account-a").mkdirs()
    File(folder.root, "accounts/other").mkdirs()

    val ids = storedAccountIds(listOf("Default", "account-a", "reauth-tmp-1", "account-c"), folder.root)

    assertEquals(setOf("a", "b", "c"), ids)
  }

  @Test
  fun `保存済みのCookieのフォルダが無くても集められる`() {
    assertEquals(setOf("a"), storedAccountIds(listOf("account-a"), folder.root))
  }

  @Test
  fun `控えはRustが起動時の掃除を始める前に取る`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())
    val onCreate = source.substringAfter("override fun onCreate(").substringBefore("override fun onPause(")
    val order = listOf("WebViewProfiles.deleteLeftovers(filesDir)", "StoredAccounts.capture(", "AppBridge.initContext(this)")
    val positions = order.map { onCreate.indexOf(it) }
    assertTrue("すべて呼ぶ: $positions", positions.all { it >= 0 })
    assertEquals("この順に呼ぶ", positions.sorted(), positions)
  }
}