package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Test

/** 拡大表示の画像を読むときの縮小率（mediaSampleSize）の単体テスト。 */
class MediaImageLoaderTest {
  @Test
  fun `長辺が上限以下なら縮小しない`() {
    assertEquals(1, mediaSampleSize(1200, 800, 4096))
    assertEquals(1, mediaSampleSize(4096, 100, 4096))
  }

  @Test
  fun `長辺が上限を超えたら上限以下になる最小の2のべき乗で縮小する`() {
    assertEquals(2, mediaSampleSize(4097, 100, 4096))
    assertEquals(2, mediaSampleSize(8192, 100, 4096))
    assertEquals(4, mediaSampleSize(8193, 100, 4096))
    assertEquals(4, mediaSampleSize(8194, 100, 4096))
    assertEquals(8, mediaSampleSize(100, 30_000, 4096))
  }

  @Test
  fun `大きさが分からない画像と上限が無い場合でも1以上を返す`() {
    assertEquals(1, mediaSampleSize(-1, -1, 4096))
    assertEquals(1, mediaSampleSize(0, 0, 0))
    assertEquals(128, mediaSampleSize(100, 100, 0))
  }
}