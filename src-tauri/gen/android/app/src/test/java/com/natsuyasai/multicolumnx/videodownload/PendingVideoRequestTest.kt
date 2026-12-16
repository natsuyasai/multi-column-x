package com.natsuyasai.multicolumnx.videodownload

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingVideoRequestTest {
  private data class Reply(
    val requestId: Long,
    val status: String,
    val detail: String,
  )

  private val replies = mutableListOf<Reply>()
  private var alive = true
  private val request = PendingVideoRequest(reply = { id, status, detail -> replies.add(Reply(id, status, detail)) }, isAlive = { alive })

  @Test
  fun `開始して結果が届くと1回だけ返す`() {
    var launched = 0
    request.begin(7, "error") { launched++ }

    assertTrue(request.complete("picked", "content://x/1"))
    // 同じ結果が重ねて届いても 2 回目は返さない
    assertFalse(request.complete("picked", "content://x/1"))

    assertEquals(1, launched)
    assertEquals(listOf(Reply(7, "picked", "content://x/1")), replies)
  }

  @Test
  fun `待っている要求が無いときの結果は返さず呼び出し側に知らせる`() {
    assertFalse(request.complete("cancelled", ""))

    assertTrue(replies.isEmpty())
  }

  @Test
  fun `破棄すると待っている要求へabortedを返し以後の結果は返さない`() {
    request.begin(3, "error") {}

    request.destroy()
    val delivered = request.complete("picked", "content://x/1")

    assertEquals(listOf(Reply(3, "aborted", "")), replies)
    assertFalse(delivered)
  }

  @Test
  fun `破棄後に開始を求められたら起動せずすぐabortedを返す`() {
    request.destroy()
    var launched = false

    request.begin(4, "error") { launched = true }

    assertFalse(launched)
    assertEquals(listOf(Reply(4, "aborted", "")), replies)
  }

  @Test
  fun `画面が終了に向かっているときに開始を求められたら起動せずすぐabortedを返す`() {
    alive = false
    var launched = false

    request.begin(5, "error") { launched = true }

    assertFalse(launched)
    assertEquals(listOf(Reply(5, "aborted", "")), replies)
  }

  @Test
  fun `画面の操作を起動できなかったときは指定の結果を返し待ちを残さない`() {
    request.begin(6, "permission") { throw IllegalStateException("not attached") }

    assertEquals(listOf(Reply(6, "permission", "IllegalStateException")), replies)
    assertFalse(request.complete("picked", "content://x/1"))
  }

  @Test
  fun `待っている要求が無ければ破棄しても何も返さない`() {
    request.destroy()

    assertTrue(replies.isEmpty())
  }
}