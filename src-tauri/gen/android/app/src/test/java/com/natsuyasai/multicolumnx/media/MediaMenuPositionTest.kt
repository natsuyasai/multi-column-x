package com.natsuyasai.multicolumnx.media

import io.kotest.property.Arb
import io.kotest.property.arbitrary.int
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

/** 長押しメニューを置く位置（computeMediaMenuPosition）の単体テストとプロパティベーステスト。 */
class MediaMenuPositionTest {
  private fun position(
    anchorX: Int,
    anchorY: Int,
  ) = computeMediaMenuPosition(anchorX, anchorY, 200, 100, 1000, 800)

  @Test
  fun `収まる場合は指の位置に置く`() {
    assertEquals(100 to 50, position(100, 50))
    assertEquals(800 to 700, position(800, 700))
  }

  @Test
  fun `はみ出す軸は指の反対側へ反転する`() {
    assertEquals(701 to 50, position(901, 50))
    assertEquals(100 to 601, position(100, 701))
  }

  @Test
  fun `反転しても収まらない軸は内側へ寄せる`() {
    assertEquals(50 to 20, computeMediaMenuPosition(150, 90, 200, 100, 250, 120))
  }

  @Test
  fun `メニューが領域より大きい場合は左上に置く`() {
    assertEquals(0 to 0, computeMediaMenuPosition(50, 50, 400, 300, 200, 100))
  }

  @Test
  fun `指の位置が領域の外でも領域の中に収める`() {
    assertEquals(0 to 0, position(-30, -10))
    assertEquals(800 to 700, position(5000, 5000))
  }

  @Test
  fun `位置は常に0以上でメニューが領域以下なら領域の中に収まる`() {
    runBlocking {
      forAll(
        2000,
        Arb.int(-500..3000),
        Arb.int(-500..3000),
        Arb.int(0..1500),
        Arb.int(0..2000),
      ) { anchorX, anchorY, menu, area ->
        val (x, y) = computeMediaMenuPosition(anchorX, anchorY, menu, menu, area, area)
        x >= 0 && y >= 0 && (menu > area || (x + menu <= area && y + menu <= area))
      }
    }
  }
}