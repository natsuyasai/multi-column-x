package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 拡大表示で読み込んでよい URL（MediaLayerUrls）の単体テスト。 */
class MediaLayerUrlsTest {
  @Test
  fun `xの画像配信ホストのhttpsのurlは画像として許可する`() {
    assertTrue(isAllowedMediaImageUrl("https://pbs.twimg.com/media/abc?format=jpg&name=large"))
  }

  @Test
  fun `xの動画配信ホストのhttpsのurlは動画として許可する`() {
    assertTrue(isAllowedMediaVideoUrl("https://video.twimg.com/amplify_video/1/vid/a.mp4?tag=12"))
  }

  @Test
  fun `画像と動画の配信ホストは取り違えない`() {
    assertFalse(isAllowedMediaImageUrl("https://video.twimg.com/a.jpg"))
    assertFalse(isAllowedMediaVideoUrl("https://pbs.twimg.com/a.mp4"))
  }

  @Test
  fun `別のホストや似たホストは許可しない`() {
    listOf(
      "https://example.com/media/a",
      "https://pbs.twimg.com.example.com/media/a",
      "https://evilpbs.twimg.com/media/a",
      "https://sub.pbs.twimg.com/media/a",
      "https://PBS.twimg.com/media/a",
      "https://example.com\\@pbs.twimg.com/media/a",
      "https://example.com/?u=https://pbs.twimg.com/a",
    ).forEach { assertFalse(it, isAllowedMediaImageUrl(it)) }
  }

  @Test
  fun `httpsでないurlとホストの無い文字列は許可しない`() {
    listOf(
      "http://pbs.twimg.com/media/a",
      "file://pbs.twimg.com/media/a",
      "content://pbs.twimg.com/media/a",
      "HTTPS://pbs.twimg.com/media/a",
      "//pbs.twimg.com/media/a",
      "pbs.twimg.com/media/a",
      "https:pbs.twimg.com",
      "",
    ).forEach { assertFalse(it, isAllowedMediaImageUrl(it)) }
  }

  @Test
  fun `ポート指定やユーザー情報のあるurlは許可しない`() {
    listOf(
      "https://pbs.twimg.com:443/media/a",
      "https://pbs.twimg.com:8443/media/a",
      "https://pbs.twimg.com:/media/a",
      "https://user@pbs.twimg.com/media/a",
      "https://@pbs.twimg.com/media/a",
    ).forEach { assertFalse(it, isAllowedMediaImageUrl(it)) }
  }

  @Test
  fun `空白や制御文字や非ascii文字を含むurlは許可しない`() {
    listOf(
      "https://pbs.twimg.com/media/a b",
      " https://pbs.twimg.com/media/a",
      "https://pbs.twimg.com/media/a\n",
      "https://pbs.twimg.com/media/あ",
    ).forEach { assertFalse(it, isAllowedMediaImageUrl(it)) }
  }

  @Test
  fun `urlは2048文字まで許可し超えると許可しない`() {
    val base = "https://pbs.twimg.com/media/"
    val longest = base + "a".repeat(2048 - base.length)

    assertTrue(isAllowedMediaImageUrl(longest))
    assertFalse(isAllowedMediaImageUrl(longest + "a"))
  }

  @Test
  fun `動画の読み込みには別のドメインへのリダイレクトを許可しないヘッダを付ける`() {
    assertEquals(mapOf("android-allow-cross-domain-redirect" to "0"), MEDIA_VIDEO_REQUEST_HEADERS)
  }
}