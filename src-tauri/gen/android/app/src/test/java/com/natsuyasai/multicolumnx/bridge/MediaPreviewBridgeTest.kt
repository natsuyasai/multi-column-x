package com.natsuyasai.multicolumnx.bridge

import com.natsuyasai.multicolumnx.media.MediaGestureGate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 拡大表示の要求のブリッジ（MediaPreviewBridge）の単体テスト。 */
class MediaPreviewBridgeTest {
  private val gate = MediaGestureGate()
  private val requests = mutableListOf<Pair<String, String>>()
  private var now = 1500L
  private val bridge =
    MediaPreviewBridge("column-1", gate, { source, payload -> requests.add(source to payload) }, { now })

  private fun press(at: Long = now - 500) = gate.onDown("column-1", at, 0f, 0f)

  private fun payload(
    requestId: Long = 1,
    padding: Int = 0,
  ) = """{"requestId":$requestId,"pad":"${"a".repeat(padding)}"}"""

  private fun send(payload: String = payload()) = bridge.handle(BridgeMessage.OpenMediaPreview(payload))

  @Test
  fun `長押し中の要求は保持している送信元の名前で渡す`() {
    press()

    send(payload(3))

    assertEquals(listOf("column-1" to payload(3)), requests)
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
    send(payload(1))
    press(now)
    now += 499
    send(payload(2))
    now += 1
    send(payload(3))

    assertEquals(listOf(1L, 3L), requests.map { JsonRequestId.of(it.second) })
  }

  @Test
  fun `捨てた要求は間隔の起点にしない`() {
    send(payload(1))
    press()
    send(payload(2))

    assertEquals(listOf(2L), requests.map { JsonRequestId.of(it.second) })
  }

  @Test
  fun `大きすぎる要求は捨てる`() {
    press()
    val limit = payload().length

    send(payload(1, MediaPreviewBridge.MAX_PAYLOAD_CHARS - limit + 1))
    send(payload(2, MediaPreviewBridge.MAX_PAYLOAD_CHARS - limit))

    assertEquals(listOf(MediaPreviewBridge.MAX_PAYLOAD_CHARS), requests.map { it.second.length })
  }

  @Test
  fun `拡大表示以外のメッセージは無視する`() {
    press()

    bridge.handle(BridgeMessage.OpenMediaPopup("https://x.com/u/status/1/photo/1"))

    assertEquals(0, requests.size)
  }

  @Test
  fun `要求の番号が読めない要求は捨てる`() {
    press()

    for (broken in listOf("p", "{", "[]", "{}", """{"requestId":"x"}""", """{"requestId":null}""", "{\"a\":".repeat(20_000))) {
      send(broken)
    }

    assertEquals(0, requests.size)
  }

  @Test
  fun `1回の押下から受け付ける要求は1つだけである`() {
    press()
    send(payload(1))
    now += 1000
    send(payload(2))

    assertEquals(listOf(1L), requests.map { JsonRequestId.of(it.second) })
  }

  @Test
  fun `受け付けた要求は同じ番号の表示だけを確認できる`() {
    press()
    send(payload(5))

    assertTrue(gate.confirmShow("column-1", 5, now))
    assertFalse(gate.confirmShow("column-1", 6, now))
  }

  private fun envelope(
    payload: String,
    type: String = "openMediaPreview",
  ) = org.json
    .JSONObject()
    .put("type", type)
    .put("payload", payload)
    .toString()

  @Test
  fun `届いた1通から拡大表示の要求を読む`() {
    val message = readMediaPreviewMessage { envelope("""{"requestId":1}""") }

    assertEquals(BridgeMessage.OpenMediaPreview("""{"requestId":1}"""), message)
  }

  @Test
  fun `上限の長さの要求は二重にエスケープしても読める`() {
    val quotes = "\"".repeat(MediaPreviewBridge.MAX_PAYLOAD_CHARS)

    val message = readMediaPreviewMessage { envelope(quotes) }

    assertEquals(MediaPreviewBridge.MAX_PAYLOAD_CHARS, message?.payloadJson?.length)
  }

  @Test
  fun `解析より前に長さを確かめて大きすぎる1通は捨てる`() {
    val valid = envelope("a".repeat(MAX_MEDIA_PREVIEW_MESSAGE_CHARS))

    assertNull(readMediaPreviewMessage { valid })
  }

  @Test
  fun `文字列でないメッセージや読めない1通は例外を出さずに捨てる`() {
    val unreadable =
      listOf<() -> String?>(
        { null },
        { throw IllegalStateException("not a string") },
        { "" },
        { "{" },
        { "[]" },
        { "{\"a\":".repeat(20_000) },
        { """{"type":"openMediaPreview"}""" },
        { """{"type":"openMediaPreview","payload":""}""" },
        { """{"type":"openMediaPreview","payload":123}""" },
        { """{"type":"openMediaPreview","payload":{"requestId":1}}""" },
        { """{"type":"openMediaPreview","payload":null}""" },
        { """{"type":"openMediaPreview","payload":true}""" },
        { envelope("""{"requestId":1}""", type = "openMediaPopup") },
        { """{"type":1,"payload":"x"}""" },
      )

    unreadable.forEachIndexed { index, read -> assertNull("$index", readMediaPreviewMessage(read)) }
  }

  private object JsonRequestId {
    fun of(payload: String): Long = org.json.JSONObject(payload).getLong("requestId")
  }
}