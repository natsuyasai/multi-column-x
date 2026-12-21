package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertEquals
import org.junit.Test

class CssPxTest {
  private val density = 2.0f

  private fun widthPx(webViewScale: Float?): Int = cssPxToPx(427, cssPxScale(webViewScale, density))

  @Test
  fun `WebViewの実際の倍率がdensityと食い違うときは実際の倍率で変換する`() {
    assertEquals(1120, widthPx(2.625f))
  }

  @Test
  fun `倍率が取得できないときはdensityで変換する`() {
    assertEquals(854, widthPx(null))
  }

  @Test
  fun `倍率が0のときはdensityで変換する`() {
    assertEquals(854, widthPx(0f))
  }

  @Test
  fun `倍率が負のときはdensityで変換する`() {
    assertEquals(854, widthPx(-1f))
  }

  @Test
  fun `倍率が非数のときはdensityで変換する`() {
    assertEquals(854, widthPx(Float.NaN))
  }

  @Test
  fun `倍率が正の無限大のときはdensityで変換する`() {
    assertEquals(854, widthPx(Float.POSITIVE_INFINITY))
  }

  @Test
  fun `倍率が負の無限大のときはdensityで変換する`() {
    assertEquals(854, widthPx(Float.NEGATIVE_INFINITY))
  }

  @Test
  fun `px変換の小数は切り捨てる`() {
    assertEquals(2, cssPxToPx(1, 2.625f))
  }
}