package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertEquals
import org.junit.Test

/** 長押しメニューの項目（mediaMenuItems）の単体テスト。 */
class MediaMenuTest {
  private val enlarge = MediaMenuItem.ENLARGE
  private val download = MediaMenuItem.DOWNLOAD
  private val popup = MediaMenuItem.POPUP

  @Test
  fun `動画やgifを長押しすると拡大表示を含むメニューが出る`() {
    listOf(MediaKind.VIDEO, MediaKind.GIF).forEach { kind ->
      val items = mediaMenuItems(testVideoSpec(kind = kind), "column-1", false)

      assertEquals(enlarge, items.first())
    }
  }

  @Test
  fun `ダウンロードとポップアップの項目は実行できる場合だけ出る_データと投稿があり複数列表示`() {
    assertEquals(listOf(enlarge, download, popup), mediaMenuItems(testVideoSpec(), "column-1", true))
  }

  @Test
  fun `ダウンロードとポップアップの項目は実行できる場合だけ出る_データと投稿があり1列表示`() {
    assertEquals(listOf(enlarge, download), mediaMenuItems(testVideoSpec(), "column-1", false))
  }

  @Test
  fun `ダウンロードとポップアップの項目は実行できる場合だけ出る_データが無く投稿があり複数列表示`() {
    val spec = testVideoSpec(sourceUrl = null, downloadPayload = null)

    assertEquals(listOf(enlarge, popup), mediaMenuItems(spec, "column-1", true))
  }

  @Test
  fun `ダウンロードとポップアップの項目は実行できる場合だけ出る_データが無く1列表示`() {
    val spec = testVideoSpec(sourceUrl = null, downloadPayload = null)

    assertEquals(listOf(enlarge), mediaMenuItems(spec, "column-1", false))
  }

  @Test
  fun `表示ページが無ければポップアップの項目は出ない`() {
    assertEquals(
      listOf(enlarge, download),
      mediaMenuItems(testVideoSpec(popupUrl = null), "column-1", true),
    )
  }

  @Test
  fun `ポップアップ内のメニューにはポップアップの項目を出さない`() {
    assertEquals(listOf(enlarge, download), mediaMenuItems(testVideoSpec(), "popup-1", true))
  }
}