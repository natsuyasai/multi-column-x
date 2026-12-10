package com.natsuyasai.multicolumnx.column

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** ColumnTouchResolver（カラムへの指の操作による切り替え判定）のテスト。 */
class ColumnTouchResolverTest {
  private val resolver = ColumnTouchResolver()

  private fun down(
    columnId: String,
    x: Float = CENTER_X,
    activeColumnId: String? = ACTIVE,
    leftEdgePx: Int = EDGE,
    rightEdgePx: Int = EDGE,
  ): String? = resolver.onDown(columnId, activeColumnId, x, WIDTH, leftEdgePx, rightEdgePx)

  @Test
  fun `端の領域の外で非選択カラムに指を置くとその時点で切り替えを通知する`() {
    assertEquals(B, down(B))
    // 指を置いた時点で通知済みのため、離したときには重ねて通知しない
    assertNull(resolver.onUp(B))
  }

  @Test
  fun `選択中カラムがまだ無いときに指を置くと切り替えを通知する`() {
    assertEquals(B, down(B, activeColumnId = null))
  }

  @Test
  fun `選択中カラムに指を置いても切り替えを通知しない`() {
    assertNull(down(ACTIVE))
    assertNull(resolver.onUp(ACTIVE))
  }

  @Test
  fun `選択中カラムの端の領域で指を置いて離しても切り替えを通知しない`() {
    assertNull(down(ACTIVE, x = 0f))
    assertNull(resolver.onUp(ACTIVE))
  }

  @Test
  fun `端の領域で指を置いただけでは切り替えを通知しない`() {
    assertNull(down(B, x = 0f))
  }

  @Test
  fun `端の領域で始めた操作は指を離した時点で切り替えを通知する`() {
    down(B, x = 0f)

    assertEquals(B, resolver.onUp(B))
    // 一度通知したら状態は残らない
    assertNull(resolver.onUp(B))
  }

  @Test
  fun `端の領域で始めた操作が取り消されたら切り替えを通知しない`() {
    down(B, x = 0f)

    resolver.onCancel(B)

    assertNull(resolver.onUp(B))
    assertEquals(C, down(C))
  }

  @Test
  fun `2本目の指は切り替えの判定に使わない`() {
    assertEquals(B, down(B))

    assertNull(down(C))
    assertNull(resolver.onUp(C))
  }

  @Test
  fun `2本目の指が触れても端の領域で始めた1本目の操作の保留は保たれる`() {
    down(B, x = 0f)

    assertNull(down(C))
    resolver.onCancel(C)

    assertEquals(B, resolver.onUp(B))
  }

  @Test
  fun `1本目の指を離した後は別のカラムの指を判定する`() {
    down(B)
    resolver.onUp(B)

    assertEquals(C, down(C))
  }

  @Test
  fun `同じカラムに指を置き直すと前の操作の保留は引き継がない`() {
    down(B, x = 0f)

    assertEquals(B, down(B))
    assertNull(resolver.onUp(B))
  }

  @Test
  fun `左端の領域の内側ぎりぎりでは切り替えを保留する`() {
    assertNull(down(B, x = EDGE - 1f))
    assertEquals(B, resolver.onUp(B))
  }

  @Test
  fun `左端の領域の境界ちょうどでは切り替えを通知する`() {
    assertEquals(B, down(B, x = EDGE.toFloat()))
  }

  @Test
  fun `右端の領域の手前では切り替えを通知する`() {
    assertEquals(B, down(B, x = WIDTH - EDGE - 1f))
  }

  @Test
  fun `右端の領域の境界ちょうどでは切り替えを保留する`() {
    assertNull(down(B, x = (WIDTH - EDGE).toFloat()))
    assertEquals(B, resolver.onUp(B))
  }

  @Test
  fun `端の領域の幅が0なら画面の左端でも切り替えを通知する`() {
    assertEquals(B, down(B, x = 0f, leftEdgePx = 0, rightEdgePx = 0))
  }

  @Test
  fun `端の領域の幅が0なら画面の右端でも切り替えを通知する`() {
    assertEquals(B, down(B, x = WIDTH - 1f, leftEdgePx = 0, rightEdgePx = 0))
  }

  @Test
  fun `操作中のカラムを削除したら他のカラムの指を判定する`() {
    down(B, x = 0f)

    resolver.forget(B)

    assertNull(resolver.onUp(B))
    assertEquals(C, down(C))
  }

  @Test
  fun `操作中でないカラムを削除しても進行中の操作は保たれる`() {
    down(B, x = 0f)

    resolver.forget(C)

    assertEquals(B, resolver.onUp(B))
  }

  private companion object {
    const val ACTIVE = "column-a"
    const val B = "column-b"
    const val C = "column-c"
    const val WIDTH = 1000
    const val EDGE = 50
    const val CENTER_X = 500f
  }
}