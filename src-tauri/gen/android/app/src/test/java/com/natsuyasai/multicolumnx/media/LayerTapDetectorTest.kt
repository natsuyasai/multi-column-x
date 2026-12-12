package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 重ね表示への接触の判定（LayerTapDetector）の単体テスト。 */
class LayerTapDetectorTest {
  private val detector = LayerTapDetector(slopPx = 10f)

  private fun down(at: Long = 1000) = detector.onDown(100f, 200f, at)

  @Test
  fun `拡大表示はタップか戻る操作で閉じる_指を動かさない短いタップ`() {
    down()
    detector.onMove(106f, 208f)

    assertTrue(detector.onUp(1499))
  }

  @Test
  fun `画像を長押しすると画面全体の拡大表示が出て指を離しても残る_押下を受けていない解放は閉じない`() {
    assertFalse(detector.onUp(1000))
  }

  @Test
  fun `解放は1回の押下につき1回だけタップになる`() {
    down()
    detector.onUp(1100)

    assertFalse(detector.onUp(1100))
  }

  @Test
  fun `拡大表示中のほかの指の操作では何も起きない_スワイプ`() {
    down()

    assertTrue(detector.onMove(111f, 200f))
    detector.onMove(100f, 200f)

    assertFalse(detector.onUp(1100))
  }

  @Test
  fun `拡大表示中のほかの指の操作では何も起きない_ピンチ`() {
    down()
    detector.onPointerDown()

    assertFalse(detector.onUp(1100))
  }

  @Test
  fun `拡大表示中のほかの指の操作では何も起きない_長押し`() {
    down()

    assertFalse(detector.onUp(1500))
  }

  @Test
  fun `長押しメニューは下の画面に影響せず閉じる_スクロールはslopを超えた移動で知らせる`() {
    down()

    assertFalse(detector.onMove(110f, 200f))
    assertTrue(detector.onMove(100f, 211f))
  }

  @Test
  fun `押下を受けていない移動は知らせない`() {
    assertFalse(detector.onMove(500f, 500f))
  }

  @Test
  fun `取り消された接触はタップにしない`() {
    down()
    detector.onCancel()

    assertFalse(detector.onUp(1100))
  }

  @Test
  fun `次の接触では前の接触の状態を引き継がない`() {
    down()
    detector.onPointerDown()
    detector.onUp(1100)
    down(2000)

    assertTrue(detector.onUp(2100))
  }
}