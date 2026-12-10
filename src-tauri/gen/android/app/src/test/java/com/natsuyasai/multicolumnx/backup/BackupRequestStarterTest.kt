package com.natsuyasai.multicolumnx.backup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BackupRequestStarterTest {
  private val notified = mutableListOf<Pair<String, String>>()
  private val errors = mutableListOf<String>()
  private var pending: String? = null
  private var launchCount = 0

  private fun starter(alive: Boolean) =
    BackupRequestStarter(
      isAlive = { alive },
      notify = { status, detail -> notified.add(status to detail) },
      onError = { message, _ -> errors.add(message) },
    )

  @Test
  fun `破棄済みの画面では保存先の選択を開かず中断を1回だけ伝え一時ファイルの記録も残さない`() {
    pending = "old"
    starter(alive = false).start(
      setPending = { pending = "temp" },
      clearPending = { pending = null },
      launch = { launchCount++ },
    )

    assertEquals(0, launchCount)
    assertEquals(listOf("interrupted" to ""), notified)
    assertEquals(null, pending)
  }

  @Test
  fun `保存先の選択を開けなかったときは中断を1回だけ伝え一時ファイルの記録も残さない`() {
    starter(alive = true).start(
      setPending = { pending = "temp" },
      clearPending = { pending = null },
      launch = { throw IllegalStateException("launch failed") },
    )

    assertEquals(listOf("interrupted" to ""), notified)
    assertEquals(null, pending)
    assertEquals(1, errors.size)
  }

  @Test
  fun `読み込みで画面が破棄済みならファイルの選択を開かず中断を1回だけ伝える`() {
    var destPath: String? = "old"
    var maxBytes = 5L
    starter(alive = false).start(
      setPending = {
        destPath = "dest"
        maxBytes = 10L
      },
      clearPending = {
        destPath = null
        maxBytes = 0L
      },
      launch = { launchCount++ },
    )

    assertEquals(0, launchCount)
    assertEquals(listOf("interrupted" to ""), notified)
    assertEquals(null, destPath)
    assertEquals(0L, maxBytes)
  }

  @Test
  fun `読み込みでファイルの選択を開けなかったときは中断を1回だけ伝え保留を戻す`() {
    var destPath: String? = null
    var maxBytes = 0L
    starter(alive = true).start(
      setPending = {
        destPath = "dest"
        maxBytes = 10L
      },
      clearPending = {
        destPath = null
        maxBytes = 0L
      },
      launch = { throw RuntimeException("launch failed") },
    )

    assertEquals(listOf("interrupted" to ""), notified)
    assertEquals(null, destPath)
    assertEquals(0L, maxBytes)
  }

  @Test
  fun `選択を開けたときは保留を残し通知しない`() {
    starter(alive = true).start(
      setPending = { pending = "temp" },
      clearPending = { pending = null },
      launch = { launchCount++ },
    )

    assertEquals(1, launchCount)
    assertTrue(notified.isEmpty())
    assertEquals("temp", pending)
  }
}