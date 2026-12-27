package com.natsuyasai.multicolumnx.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** PopupSessionBridge（ポップアップ連携メッセージ → コールバック振り分け）のテスト。 */
class PopupSessionBridgeTest {
  private val switchSessionCalls = mutableListOf<Triple<String, String, String>>()
  private val reportOfficialSettingsCalls = mutableListOf<Pair<String, String>>()
  private val closePopupCalls = mutableListOf<String>()
  private val downloadVideoCalls = mutableListOf<String>()

  private var currentUrl: String? = "https://x.com/actual"

  private fun bridge(accountId: String = "acc1") =
    PopupSessionBridge(
      "popup-1",
      accountId,
      { currentUrl },
      { popupId, accountId, url -> switchSessionCalls.add(Triple(popupId, accountId, url)) },
      { accountId, snapshot -> reportOfficialSettingsCalls.add(Pair(accountId, snapshot)) },
      { popupId -> closePopupCalls.add(popupId) },
      { payloadJson -> downloadVideoCalls.add(payloadJson) },
    )

  @Test
  fun `アカウントの切替はページの申告ではなくWebViewの現在のURLで行う`() {
    val message = parseBridgeMessage("""{"type":"switchPopupSession","accountId":"acc2","url":"https://evil.example/"}""")!!

    bridge().handle(message)

    assertEquals(listOf(Triple("popup-1", "acc2", "https://x.com/actual")), switchSessionCalls)
  }

  @Test
  fun `現在のURLが分からなければアカウントを切り替えない`() {
    currentUrl = null

    bridge().handle(parseBridgeMessage("""{"type":"switchPopupSession","accountId":"acc2","url":"https://x.com/foo"}""")!!)

    assertTrue(switchSessionCalls.isEmpty())
  }

  @Test
  fun `公式設定の報告はページの申告に関わらずポップアップのアカウントで届く`() {
    val message = parseBridgeMessage("""{"type":"reportOfficialSettings","accountId":"acc2","snapshot":"{}"}""")!!

    bridge(accountId = "acc1").handle(message)

    assertEquals(listOf(Pair("acc1", "{}")), reportOfficialSettingsCalls)
  }

  @Test
  fun `アカウントの無いポップアップからの公式設定の報告は無視する`() {
    bridge(accountId = "").handle(parseBridgeMessage("""{"type":"reportOfficialSettings","accountId":"acc2","snapshot":"{}"}""")!!)

    assertTrue(reportOfficialSettingsCalls.isEmpty())
  }

  @Test
  fun `closepopupメッセージはポップアップidを付けてコールバックへ転送される`() {
    bridge().handle(BridgeMessage.ClosePopup)

    assertEquals(listOf("popup-1"), closePopupCalls)
  }

  @Test
  fun `対象外のメッセージは無視される`() {
    bridge().handle(BridgeMessage.ReportApiRateLimit("payload"))

    assertTrue(switchSessionCalls.isEmpty())
    assertTrue(reportOfficialSettingsCalls.isEmpty())
    assertTrue(closePopupCalls.isEmpty())
    assertTrue(downloadVideoCalls.isEmpty())
  }

  @Test
  fun `ポップアップからのダウンロード要求はカラムの長押しと同じ保存処理に届く`() {
    val payload = """{"variants":[],"suggestedFileName":"123"}"""

    bridge().handle(BridgeMessage.DownloadVideo(payload))

    assertEquals(listOf(payload), downloadVideoCalls)
    assertTrue(switchSessionCalls.isEmpty())
    assertTrue(reportOfficialSettingsCalls.isEmpty())
    assertTrue(closePopupCalls.isEmpty())
  }
}