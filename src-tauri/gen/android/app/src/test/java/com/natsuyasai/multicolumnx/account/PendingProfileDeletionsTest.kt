package com.natsuyasai.multicolumnx.account

import com.natsuyasai.multicolumnx.SourceText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** 次回起動時に消すプロファイルの記録と、起動時の後片付け。 */
class PendingProfileDeletionsTest {
  @get:Rule
  val folder = TemporaryFolder()

  private fun pending() = PendingProfileDeletions(folder.root)

  /** 名前の一覧を持ち、[inUse] のプロファイルの削除では例外を投げるプロファイル置き場。 */
  private class FakeStore(
    names: List<String>,
    private val inUse: Set<String> = emptySet(),
  ) {
    val names = names.toMutableList()

    fun delete(name: String): Boolean {
      check(name !in inUse) { "in use" }
      return names.remove(name)
    }
  }

  private fun cleanUp(
    store: FakeStore,
    pending: PendingProfileDeletions = pending(),
  ) = deleteLeftoverProfiles(store.names.toList(), pending, store::delete)

  @Test
  fun `記録したプロファイルだけが削除され記録から外れる`() {
    pending().add("account-a")
    val store = FakeStore(listOf("Default", "account-a", "account-b"))

    cleanUp(store)

    assertEquals(listOf("Default", "account-b"), store.names)
    assertEquals(emptySet<String>(), pending().names())
  }

  @Test
  fun `削除できなかったプロファイルは記録に残り他の削除は続く`() {
    pending().add("account-a")
    pending().add("account-b")
    val store = FakeStore(listOf("account-a", "account-b"), inUse = setOf("account-a"))

    cleanUp(store)

    assertEquals(listOf("account-a"), store.names)
    assertEquals(setOf("account-a"), pending().names())
  }

  @Test
  fun `端末に無いプロファイルは記録から外れる`() {
    pending().add("account-a")
    cleanUp(FakeStore(listOf("Default")))
    assertEquals(emptySet<String>(), pending().names())
  }

  @Test
  fun `再認証の一時プロファイルは記録に無くても削除される`() {
    val store = FakeStore(listOf("Default", "reauth-tmp-1", "account-b", "reauth-tmp-2"))
    cleanUp(store)
    assertEquals(listOf("Default", "account-b"), store.names)
  }

  @Test
  fun `同じプロファイルを二度記録しても一度だけ残る`() {
    pending().add("account-a")
    pending().add("account-a")
    assertEquals(setOf("account-a"), pending().names())
    assertEquals(1, folder.root.listFiles()!!.size)
  }

  @Test
  fun `記録できなければ例外になる`() {
    val notDirectory = File(folder.root, "file").apply { writeText("x") }
    assertThrows(Exception::class.java) { PendingProfileDeletions(notDirectory).add("account-a") }
  }

  @Test
  fun `起動時に後片付けを行う`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())
    val onCreate = source.substringAfter("override fun onCreate(").substringBefore("override fun onPause(")
    assertTrue(onCreate.contains("WebViewProfiles.deleteLeftovers(filesDir)"))
  }
}