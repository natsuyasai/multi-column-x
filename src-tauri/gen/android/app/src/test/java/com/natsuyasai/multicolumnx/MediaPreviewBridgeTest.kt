package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Test

/** 拡大表示の要求のブリッジ（MediaPreviewBridge）の単体テスト。 */
class MediaPreviewBridgeTest {
  private val gate = MediaGestureGate()
  private val requests = mutableListOf<Pair<String, String>>()
  private var now = 1500L
  private val bridge =
    MediaPreviewBridge("column-1", gate, { source, payload -> requests.add(source to payload) }, { now })

  private fun press(at: Long = now - 500) = gate.onDown("column-1", at, 0f, 0f)

  private fun send(payload: String = "p") = bridge.handle(BridgeMessage.OpenMediaPreview(payload))

  @Test
  fun `長押し中の要求は保持している送信元の名前で渡す`() {
    press()

    send("payload")

    assertEquals(listOf("column-1" to "payload"), requests)
  }

  @Test
  fun `指の記録が裏付けない要求は捨てる`() {
    send()
    gate.onDown("column-2", now - 500, 0f, 0f)
    send()

    assertEquals(0, requests.size)
  }

  @Test
  fun `直前に受け付けてから500ms未満の要求は捨てる`() {
    press()
    send("1")
    now += 499
    send("2")
    now += 1
    send("3")

    assertEquals(listOf("1", "3"), requests.map { it.second })
  }

  @Test
  fun `捨てた要求は間隔の起点にしない`() {
    send("1")
    press()
    send("2")

    assertEquals(listOf("2"), requests.map { it.second })
  }

  @Test
  fun `大きすぎる要求は捨てる`() {
    press()

    send("a".repeat(65_537))
    send("a".repeat(65_536))

    assertEquals(listOf(65_536), requests.map { it.second.length })
  }

  @Test
  fun `拡大表示以外のメッセージは無視する`() {
    press()

    bridge.handle(BridgeMessage.OpenMediaPopup("https://x.com/u/status/1/photo/1"))

    assertEquals(0, requests.size)
  }
}