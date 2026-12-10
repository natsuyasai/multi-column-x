package com.natsuyasai.multicolumnx.media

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
    assertFalse(gate.accept("column-1", 1000, 1))
    press()
    assertFalse(gate.accept("column-2", 1500, 1))
  }

  /** 新しい押下を作り、その時点の受け付けを試す。 */
  private fun acceptedAfter(
    heldMs: Long,
    viewId: String = "column-1",
  ): Boolean {
    val fresh = MediaGestureGate()
    fresh.onDown(viewId, 1000, 10f, 20f)
    return fresh.accept(viewId, 1000 + heldMs, 1)
  }

  @Test
  fun `長押し中の指は300ms以上5000ms以下の間だけ受け付ける`() {
    assertFalse(acceptedAfter(299))
    assertTrue(acceptedAfter(300))
    assertTrue(acceptedAfter(5000))
    assertFalse(acceptedAfter(5001))
  }

  @Test
  fun `長押しを終えた指は離してから300msの間だけ受け付ける`() {
    fun acceptedAfterRelease(afterMs: Long): Boolean {
      val fresh = MediaGestureGate()
      fresh.onDown("column-1", 1000, 10f, 20f)
      fresh.onUp("column-1", 1400)
      return fresh.accept("column-1", 1400 + afterMs, 1)
    }

    assertTrue(acceptedAfterRelease(300))
    assertFalse(acceptedAfterRelease(301))
  }

  @Test
  fun `300ms未満で離した指は受け付けない`() {
    press()
    gate.onUp("column-1", 1299)

    assertFalse(gate.accept("column-1", 1400, 1))
  }

  @Test
  fun `離した記録は最初のものを保つ`() {
    press()
    gate.onUp("column-1", 1400)
    gate.onUp("column-1", 3000)

    assertFalse(gate.accept("column-1", 3000, 1))
  }

  @Test
  fun `長押しではない触れ方では何も出ない_同じwebviewの2本目の指`() {
    press()
    gate.onPointerDown("column-1")

    assertFalse(gate.accept("column-1", 1500, 1))
  }

  @Test
  fun `長押しではない触れ方では何も出ない_別のwebviewの指`() {
    press("column-1", 1000)
    press("column-2", 1100)

    assertFalse(gate.accept("column-1", 1600, 1))
    assertFalse(gate.accept("column-2", 1600, 1))
  }

  @Test
  fun `離した後の別のwebviewの指は2本目と数えない`() {
    press("column-1", 1000)
    gate.onUp("column-1", 1050)
    press("column-2", 1100)

    assertTrue(gate.accept("column-2", 1600, 1))
  }

  @Test
  fun `離した記録の無い古い指は2本目の判定に数えない`() {
    press("column-1", 1000)
    press("column-2", 11_000)

    assertTrue(gate.accept("column-2", 11_500, 1))
  }

  @Test
  fun `置き直した指は前の接触の2本指の印を引き継がない`() {
    press()
    gate.onPointerDown("column-1")
    gate.onUp("column-1", 1200)
    press("column-1", 2000)

    assertTrue(gate.accept("column-1", 2500, 1))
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
    assertFalse(gate.accept("column-1", 1500, 1))
  }

  @Test
  fun `指がslopを超えて動いた押下は受け付けない`() {
    val moving = MediaGestureGate(slopPx = 20f)
    moving.onDown("column-1", 1000, 100f, 100f)
    moving.onMove("column-1", 112f, 116f)
    assertTrue(moving.accept("column-1", 1500, 1))

    val moved = MediaGestureGate(slopPx = 20f)
    moved.onDown("column-1", 1000, 100f, 100f)
    moved.onMove("column-1", 121f, 100f)
    moved.onMove("column-1", 100f, 100f)
    assertFalse(moved.accept("column-1", 1500, 1))
  }

  @Test
  fun `1回の押下から受け付けるのは1回だけである`() {
    press()

    assertTrue(gate.accept("column-1", 1500, 1))
    assertFalse(gate.accept("column-1", 1600, 2))
    gate.onUp("column-1", 1700)
    assertFalse(gate.accept("column-1", 1800, 3))
  }

  @Test
  fun `置き直した指は新しい押下として1回受け付ける`() {
    press()
    assertTrue(gate.accept("column-1", 1500, 1))
    gate.onUp("column-1", 1600)
    press("column-1", 2000)

    assertTrue(gate.accept("column-1", 2500, 2))
  }

  @Test
  fun `受け付けから1500ms以内の同じ押下の要求は表示できる`() {
    press()
    gate.accept("column-1", 1500, 7)

    assertTrue(gate.confirmShow("column-1", 7, 1500))
    assertTrue(gate.confirmShow("column-1", 7, 3000))
    assertFalse(gate.confirmShow("column-1", 7, 3001))
  }

  @Test
  fun `指を離した後でも期限内なら表示できる`() {
    press()
    gate.accept("column-1", 1500, 7)
    gate.onUp("column-1", 1550)

    assertTrue(gate.confirmShow("column-1", 7, 1600))
  }

  @Test
  fun `受け付けていない要求は表示できない`() {
    assertFalse(gate.confirmShow("column-1", 7, 1500))
    press()
    assertFalse(gate.confirmShow("column-1", 7, 1500))
    gate.accept("column-1", 1500, 7)
    assertFalse(gate.confirmShow("column-1", 8, 1500))
    assertFalse(gate.confirmShow("column-2", 7, 1500))
  }

  @Test
  fun `受け付けた後に指を置き直した要求は表示できない`() {
    press()
    gate.accept("column-1", 1500, 7)
    gate.onUp("column-1", 1600)
    press("column-1", 1700)

    assertFalse(gate.confirmShow("column-1", 7, 1800))
  }

  @Test
  fun `先の要求の表示が遅れて届いても次の押下の要求と取り違えない`() {
    press()
    gate.accept("column-1", 1500, 1)
    gate.onUp("column-1", 1550)
    press("column-1", 1600)
    gate.accept("column-1", 2000, 2)

    assertFalse(gate.confirmShow("column-1", 1, 2100))
    assertTrue(gate.confirmShow("column-1", 2, 2100))
  }

  @Test
  fun `受け付けた後に2本目の指が置かれた要求は表示できない`() {
    press()
    gate.accept("column-1", 1500, 7)
    gate.onPointerDown("column-1")

    assertFalse(gate.confirmShow("column-1", 7, 1600))
  }

  @Test
  fun `受け付けた後に別のwebviewに指が置かれた要求は表示できない`() {
    press()
    gate.accept("column-1", 1500, 7)
    press("column-2", 1550)

    assertFalse(gate.confirmShow("column-1", 7, 1600))
  }

  @Test
  fun `受け付けた後に指が動いた要求は表示できない`() {
    val moving = MediaGestureGate(slopPx = 20f)
    moving.onDown("column-1", 1000, 100f, 100f)
    moving.accept("column-1", 1500, 7)
    moving.onMove("column-1", 100f, 121f)

    assertFalse(moving.confirmShow("column-1", 7, 1600))
  }

  @Test
  fun `受け付けた後に忘れた要求は表示できない`() {
    press()
    gate.accept("column-1", 1500, 7)
    gate.forget("column-1")

    assertFalse(gate.confirmShow("column-1", 7, 1600))
  }
}