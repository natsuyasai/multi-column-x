package com.natsuyasai.multicolumnx.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** アカウントを削除したとき、端末に残るログイン状態を片付ける処理。 */
class AccountSessionRemoverTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val cleared = mutableListOf<String>()

  private fun remover(profilesSupported: Boolean = true) =
    AccountSessionRemover({ folder.root }, { profilesSupported }, { cleared.add(it) })

  private fun snapshot(accountId: String): File =
    File(folder.root, "accounts/account-$accountId/x_cookies.txt").apply {
      parentFile!!.mkdirs()
      writeText("auth_token=abc")
    }

  @Test
  fun `プロファイルを次回起動時の削除に記録しログイン状態をすぐに消す`() {
    remover().remove("a1")
    assertEquals(setOf("account-a1"), PendingProfileDeletions(folder.root).names())
    assertEquals(listOf("account-a1"), cleared)
  }

  @Test
  fun `保存済みのCookieは対象のアカウントの分だけ消える`() {
    val target = snapshot("a1")
    val other = snapshot("b2")
    remover().remove("a1")
    assertFalse(target.parentFile!!.exists())
    assertTrue(other.exists())
  }

  @Test
  fun `プロファイルに対応しない端末では保存済みのCookieだけを消す`() {
    val target = snapshot("a1")
    remover(profilesSupported = false).remove("a1")
    assertFalse(target.exists())
    assertEquals(emptySet<String>(), PendingProfileDeletions(folder.root).names())
    assertEquals(emptyList<String>(), cleared)
  }

  @Test
  fun `パスとして解釈されうるアカウントIDは拒否する`() {
    for (id in listOf("", "..", "a/b", "a\\b", "a\nb")) {
      assertThrows("id=$id", IllegalArgumentException::class.java) { remover().remove(id) }
    }
    assertEquals(emptySet<String>(), PendingProfileDeletions(folder.root).names())
  }

  @Test
  fun `まとめて消すときは一つが失敗しても残りを続け最後に失敗を伝える`() {
    val target = snapshot("a1")
    assertThrows(IllegalArgumentException::class.java) { remover().removeAll(listOf("../x", "a1")) }
    assertFalse(target.exists())
    assertEquals(setOf("account-a1"), PendingProfileDeletions(folder.root).names())
  }
}