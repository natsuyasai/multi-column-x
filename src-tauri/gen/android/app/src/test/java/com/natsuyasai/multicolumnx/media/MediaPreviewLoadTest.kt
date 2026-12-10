package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 拡大表示の読み込みの状態（MediaPreviewLoad）の単体テスト。 */
class MediaPreviewLoadTest {
  private val photo = MediaPreviewLoad.start(MediaKind.PHOTO, true)

  @Test
  fun `先にサムネイルが拡大され高解像度が読めたら差し替わる`() {
    assertTrue(photo.showsSpinner)
    assertFalse(photo.showsThumbnail)

    val thumbnail = photo.thumbnailResult(true)
    assertTrue(thumbnail.showsThumbnail)
    assertTrue(thumbnail.showsSpinner)
    assertFalse(thumbnail.showsSource)

    val loaded = thumbnail.sourceResult(true)
    assertTrue(loaded.showsSource)
    assertFalse(loaded.showsThumbnail)
    assertFalse(loaded.showsSpinner)
    assertNull(loaded.failure)
  }

  @Test
  fun `高解像度が先に読めた場合は後から読めたサムネイルを出さない`() {
    val loaded = photo.sourceResult(true).thumbnailResult(true)

    assertTrue(loaded.showsSource)
    assertFalse(loaded.showsThumbnail)
  }

  @Test
  fun `高解像度の画像の読み込みに失敗するとサムネイルのままになる`() {
    val failed = photo.thumbnailResult(true).sourceResult(false)

    assertTrue(failed.showsThumbnail)
    assertFalse(failed.showsSpinner)
    assertEquals(MediaFailure.LOAD_FAILED, failed.failure)
    assertFalse(failed.shouldClose)
  }

  @Test
  fun `サムネイルも表示できない場合は拡大表示が閉じる`() {
    assertTrue(photo.thumbnailResult(false).sourceResult(false).shouldClose)
    assertTrue(photo.sourceResult(false).thumbnailResult(false).shouldClose)
    assertFalse(photo.thumbnailResult(false).shouldClose)
    assertFalse(photo.thumbnailResult(false).sourceResult(true).shouldClose)
  }

  @Test
  fun `再生できない動画はサムネイルの拡大表示のままになる_取得できないかhls形式だけ`() {
    listOf(MediaKind.VIDEO, MediaKind.GIF).forEach { kind ->
      val start = MediaPreviewLoad.start(kind, false)
      assertFalse(start.shouldClose)
      assertFalse(start.showsSpinner)

      val shown = start.thumbnailResult(true)
      assertTrue(shown.showsThumbnail)
      assertEquals(MediaFailure.PLAY_FAILED, shown.failure)
    }
  }

  @Test
  fun `再生できない動画はサムネイルの拡大表示のままになる_再生に失敗`() {
    val playing = MediaPreviewLoad.start(MediaKind.VIDEO, true).thumbnailResult(true).sourceResult(true)

    val failed = playing.sourceResult(false)

    assertTrue(failed.showsThumbnail)
    assertEquals(MediaFailure.PLAY_FAILED, failed.failure)
  }

  @Test
  fun `失敗した後と表示できた後の成功では状態が変わらない`() {
    val failed = photo.sourceResult(false)
    assertEquals(failed, failed.sourceResult(true))
    val loaded = photo.sourceResult(true)
    assertEquals(loaded, loaded.sourceResult(true))
  }

  @Test
  fun `サムネイルの結果は最初のものを保つ`() {
    val shown = photo.thumbnailResult(true)

    assertEquals(shown, shown.thumbnailResult(false))
  }
}