package com.natsuyasai.multicolumnx.account

import com.natsuyasai.multicolumnx.SourceText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** ログイン画面が結果を書かないまま破棄されたときに書く、取り消しの結果。 */
class AbandonedLoginTest {
  @Test
  fun `未完了のまま終了した画面は取り消しを書く`() {
    assertEquals("add_account_login_cancelled", abandonedLoginSentinel("add", finished = false, isFinishing = true))
    assertEquals("reauth_cancelled", abandonedLoginSentinel("reauth", finished = false, isFinishing = true))
  }

  @Test
  fun `作り直される画面では取り消しを書かない`() {
    assertEquals(null, abandonedLoginSentinel("add", finished = false, isFinishing = false))
  }

  @Test
  fun `結果を書き終えた画面では取り消しを書かない`() {
    assertEquals(null, abandonedLoginSentinel("add", finished = true, isFinishing = true))
    assertEquals(null, abandonedLoginSentinel("reauth", finished = true, isFinishing = true))
  }

  @Test
  fun `画面の破棄で取り消しの判定を使う`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/account/AddAccount.kt").readText())
    val onDestroy = source.substringAfter("override fun onDestroy()").substringBefore("override fun ")
    assertTrue(onDestroy.contains("abandonedLoginSentinel("))
  }

  @Test
  fun `Rustが待つのをやめる10分より前にログイン画面を時間切れにする`() {
    assertFalse(isLoginExpired(startedAt = 1_000, now = 1_000 + 9 * 60_000))
    assertTrue(isLoginExpired(startedAt = 1_000, now = 1_000 + 10 * 60_000))
    assertTrue(isLoginExpired(startedAt = 1_000, now = 1_000 + 10 * 60_000 - 2_000))
  }

  @Test
  fun `開始時刻が分からなければ時間切れにしない`() {
    assertFalse(isLoginExpired(startedAt = 0, now = 100 * 60_000))
  }
}