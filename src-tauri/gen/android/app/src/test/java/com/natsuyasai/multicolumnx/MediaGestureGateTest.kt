package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 指の記録（MediaGestureGate）の単体テスト。 */
class MediaGestureGateTest {
  private val gate = MediaGestureGate()

  private fun press(
    viewId: String = "column-1",
    at: Long = 1000,
  ) = gate.onDown(viewId, at, 10f, 20f)

  @Test
  fun `指の記録が無ければ受け付けない`() {
    assertFalse(gate.accepts("column-1", 1000))
    press()
    assertFalse(gate.accepts("column-2", 1500))
  }

  @Test
  fun `長押し中の指は300ms以上5000ms以下の間だけ受け付ける`() {
    press()

    assertFalse(gate.accepts("column-1", 1299))
    assertTrue(gate.accepts("column-1", 1300))
    assertTrue(gate.accepts("column-1", 6000))
    assertFalse(gate.accepts("column-1", 6001))
  }

  @Test
  fun `長押しを終えた指は離してから1000msの間だけ受け付ける`() {
    press()
    gate.onUp("column-1", 1400)

    assertTrue(gate.accepts("column-1", 2400))
    assertFalse(gate.accepts("column-1", 2401))
  }

  @Test
  fun `300ms未満で離した指は受け付けない`() {
    press()
    gate.onUp("column-1", 1299)

    assertFalse(gate.accepts("column-1", 1400))
  }

  @Test
  fun `離した記録は最初のものを保つ`() {
    press()
    gate.onUp("column-1", 1400)
    gate.onUp("column-1", 3000)

    assertFalse(gate.accepts("column-1", 3000))
  }

  @Test
  fun `長押しではない触れ方では何も出ない_同じwebviewの2本目の指`() {
    press()
    gate.onPointerDown("column-1")

    assertFalse(gate.accepts("column-1", 1500))
  }

  @Test
  fun `長押しではない触れ方では何も出ない_別のwebviewの指`() {
    press("column-1", 1000)
    press("column-2", 1100)

    assertFalse(gate.accepts("column-1", 1600))
    assertFalse(gate.accepts("column-2", 1600))
  }

  @Test
  fun `離した後の別のwebviewの指は2本目と数えない`() {
    press("column-1", 1000)
    gate.onUp("column-1", 1050)
    press("column-2", 1100)

    assertTrue(gate.accepts("column-2", 1600))
  }

  @Test
  fun `離した記録の無い古い指は2本目の判定に数えない`() {
    press("column-1", 1000)
    press("column-2", 11_000)

    assertTrue(gate.accepts("column-2", 11_500))
  }

  @Test
  fun `置き直した指は前の接触の2本指の印を引き継がない`() {
    press()
    gate.onPointerDown("column-1")
    gate.onUp("column-1", 1200)
    press("column-1", 2000)

    assertTrue(gate.accepts("column-1", 2500))
  }

  @Test
  fun `指が乗っている間だけ押下中になる`() {
    assertFalse(gate.isPressing("column-1"))
    press()
    assertTrue(gate.isPressing("column-1"))
    gate.onUp("column-1", 1500)
    assertFalse(gate.isPressing("column-1"))
  }

  @Test
  fun `指を置いた画面座標を返し忘れた記録は無くなる`() {
    press()

    assertEquals(10f to 20f, gate.anchor("column-1"))
    gate.forget("column-1")
    assertNull(gate.anchor("column-1"))
    assertFalse(gate.accepts("column-1", 1500))
  }
}