package com.natsuyasai.multicolumnx.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** BridgeMessages（parseBridgeMessage）の単体テスト。 */
class BridgeMessagesTest {
  @Test
  fun `switchpopupsessionを正しく解釈する`() {
    val message =
      parseBridgeMessage(
        """{"type":"switchPopupSession","accountId":"acc2","url":"https://x.com/foo"}""",
      )

    assertEquals(BridgeMessage.SwitchPopupSession("acc2"), message)
  }

  @Test
  fun `reportofficialsettingsを正しく解釈する`() {
    val message =
      parseBridgeMessage(
        """{"type":"reportOfficialSettings","accountId":"acc2","snapshot":"{\"theme\":\"dark\"}"}""",
      )

    assertEquals(
      BridgeMessage.ReportOfficialSettings("""{"theme":"dark"}"""),
      message,
    )
  }

  @Test
  fun `closepopupを正しく解釈する`() {
    val message = parseBridgeMessage("""{"type":"closePopup"}""")

    assertEquals(BridgeMessage.ClosePopup, message)
  }

  @Test
  fun `downloadvideoを正しく解釈する`() {
    val message =
      parseBridgeMessage("""{"type":"downloadVideo","payload":"{\"variants\":[]}"}""")

    assertEquals(BridgeMessage.DownloadVideo("""{"variants":[]}"""), message)
  }

  @Test
  fun `reportapiratelimitを正しく解釈する`() {
    val message =
      parseBridgeMessage("""{"type":"reportApiRateLimit","payload":"{\"limit\":500}"}""")

    assertEquals(BridgeMessage.ReportApiRateLimit("""{"limit":500}"""), message)
  }

  @Test
  fun `jsonとして解釈できない文字列はnullを返す`() {
    assertNull(parseBridgeMessage("not json"))
  }

  @Test
  fun `typeが欠落している場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"accountId":"acc2","url":"https://x.com"}"""))
  }

  @Test
  fun `typeが未知の値の場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"unknown"}"""))
  }

  @Test
  fun `switchpopupsessionでaccountidが欠落している場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"switchPopupSession","url":"https://x.com"}"""))
  }

  @Test
  fun `switchpopupsessionはurlが無くても解釈する`() {
    // URL は WebView から読むため、ページの申告は要らない
    assertEquals(
      BridgeMessage.SwitchPopupSession("acc2"),
      parseBridgeMessage("""{"type":"switchPopupSession","accountId":"acc2"}"""),
    )
  }

  @Test
  fun `reportofficialsettingsはaccountidが無くても解釈する`() {
    assertEquals(
      BridgeMessage.ReportOfficialSettings("{}"),
      parseBridgeMessage("""{"type":"reportOfficialSettings","snapshot":"{}"}"""),
    )
  }

  @Test
  fun `reportofficialsettingsでsnapshotが欠落している場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"reportOfficialSettings","accountId":"acc2"}"""))
  }

  @Test
  fun `downloadvideoでpayloadが空文字の場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"downloadVideo","payload":""}"""))
  }

  @Test
  fun `reportapiratelimitでpayloadが欠落している場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"reportApiRateLimit"}"""))
  }

  @Test
  fun `openmediapopupを正しく解釈する`() {
    val message =
      parseBridgeMessage("""{"type":"openMediaPopup","url":"https://x.com/u/status/1/photo/1"}""")

    assertEquals(BridgeMessage.OpenMediaPopup("https://x.com/u/status/1/photo/1"), message)
  }

  @Test
  fun `openmediapopupでurlが欠落または空文字の場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"openMediaPopup"}"""))
    assertNull(parseBridgeMessage("""{"type":"openMediaPopup","url":""}"""))
  }

  @Test
  fun `openmediapreviewを正しく解釈する`() {
    val message =
      parseBridgeMessage("""{"type":"openMediaPreview","payload":"{\"requestId\":1}"}""")

    assertEquals(BridgeMessage.OpenMediaPreview("""{"requestId":1}"""), message)
  }

  @Test
  fun `openmediapreviewでpayloadが欠落または空文字の場合はnullを返す`() {
    assertNull(parseBridgeMessage("""{"type":"openMediaPreview"}"""))
    assertNull(parseBridgeMessage("""{"type":"openMediaPreview","payload":""}"""))
  }
}