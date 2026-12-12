package com.natsuyasai.multicolumnx.media

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 重ね表示の内容の読み取り（parseMediaLayerSpec）の単体テスト。 */
class MediaLayerSpecTest {
  private fun video(): JSONObject = JSONObject(mediaLayerSpecJson())

  private fun photo(): JSONObject =
    video()
      .put("mode", "preview")
      .put("kind", "photo")
      .put("sourceUrl", TEST_IMAGE_URL)
      .put("downloadPayload", JSONObject.NULL)
      .put("popupUrl", JSONObject.NULL)

  private fun parse(json: JSONObject) = parseMediaLayerSpec(json.toString())

  @Test
  fun `動画のメニューの内容を読む`() {
    val spec = parse(video())

    assertEquals(
      MediaLayerSpec(
        requestId = 7,
        mode = MediaLayerMode.MENU,
        kind = MediaKind.VIDEO,
        thumbnailUrl = TEST_IMAGE_URL,
        sourceUrl = TEST_VIDEO_URL,
        downloadPayload = "download",
        popupUrl = TEST_PAGE_URL,
        sound = true,
        labels = TEST_LABELS,
      ),
      spec,
    )
  }

  @Test
  fun `音の指示を含まない内容は音ありとして読む`() {
    val json = video()
    json.remove("sound")

    val spec = parse(json)

    assertEquals(true, spec?.sound)
    assertEquals(false, spec?.playsSilently())
  }

  @Test
  fun `音の指示がoffの動画は無音で再生する`() {
    val spec = parse(JSONObject(mediaLayerSpecJson(sound = false)))

    assertEquals(false, spec?.sound)
    assertEquals(true, spec?.playsSilently())
  }

  @Test
  fun `動画の無音の判定は種類と音の設定の組み合わせで決まる`() {
    // 動画: 音の設定に従う / GIF: 設定にかかわらず常に無音
    assertEquals(false, testVideoSpec(kind = MediaKind.VIDEO, sound = true).playsSilently())
    assertEquals(true, testVideoSpec(kind = MediaKind.VIDEO, sound = false).playsSilently())
    assertEquals(true, testVideoSpec(kind = MediaKind.GIF, sound = true).playsSilently())
    assertEquals(true, testVideoSpec(kind = MediaKind.GIF, sound = false).playsSilently())
  }

  @Test
  fun `jsonのnullと欠けた任意の項目はnullになる`() {
    val json = video().put("sourceUrl", JSONObject.NULL).put("downloadPayload", JSONObject.NULL)
    json.remove("popupUrl")

    val spec = parse(json)

    assertNull(spec!!.sourceUrl)
    assertNull(spec.downloadPayload)
    assertNull(spec.popupUrl)
  }

  @Test
  fun `画像の拡大表示とgifのメニューを読む`() {
    assertEquals(MediaKind.PHOTO, parse(photo())?.kind)
    assertEquals(MediaKind.GIF, parse(video().put("kind", "gif"))?.kind)
  }

  @Test
  fun `jsonでない内容は読まない`() {
    assertNull(parseMediaLayerSpec(""))
    assertNull(parseMediaLayerSpec("{"))
    assertNull(parseMediaLayerSpec("[]"))
  }

  @Test
  fun `必須の項目が欠けた内容は読まない`() {
    listOf("requestId", "mode", "kind", "thumbnailUrl", "labels").forEach { name ->
      val json = video()
      json.remove(name)

      assertNull(name, parse(json))
    }
    val labels = video()
    labels.getJSONObject("labels").remove("close")
    assertNull(parse(labels))
  }

  @Test
  fun `許可していないurlの内容は読まない`() {
    assertNull(parse(video().put("thumbnailUrl", "https://example.com/a")))
    assertNull(parse(video().put("sourceUrl", TEST_IMAGE_URL)))
    assertNull(parse(photo().put("sourceUrl", TEST_VIDEO_URL)))
    assertNull(parse(photo().put("sourceUrl", JSONObject.NULL)))
  }

  @Test
  fun `表示の仕方と種類が食い違う内容は読まない`() {
    assertNull(parse(video().put("mode", "preview")))
    assertNull(parse(photo().put("mode", "menu")))
    assertNull(parse(video().put("mode", "other")))
    assertNull(parse(video().put("kind", "other")))
  }
}