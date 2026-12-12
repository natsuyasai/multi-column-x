package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 長押しメニューの外の接触で閉じるかの判定（MenuDismissDetector）の単体テスト。 */
class MenuDismissDetectorTest {
  private val detector = MenuDismissDetector(slopPx = 10f)

  private fun down(fromEdge: Boolean = false) = detector.onDown(100f, 200f, fromEdge)

  @Test
  fun `長押しメニューは下の画面に影響せず閉じる_メニューの外のタップは指を離した時に閉じる`() {
    down()

    assertFalse(detector.onMove(105f, 200f))
    assertTrue(detector.onUp())
  }

  @Test
  fun `長押しメニューは下の画面に影響せず閉じる_スクロールは10pxを超えて動いた時点で閉じる`() {
    down()

    assertTrue(detector.onMove(100f, 211f))
  }

  @Test
  fun `取り消された接触でも閉じる`() {
    down()

    assertTrue(detector.onCancel())
  }

  @Test
  fun `接触を受けていない解放と取り消しと移動では閉じない`() {
    assertFalse(detector.onMove(500f, 500f))
    assertFalse(detector.onUp())
    assertFalse(detector.onCancel())
  }

  @Test
  fun `画面の端から始まった接触は戻るジェスチャーに任せ移動と取り消しでは閉じない`() {
    down(fromEdge = true)

    assertFalse(detector.onMove(200f, 200f))
    assertFalse(detector.onCancel())
  }

  @Test
  fun `画面の端から始まった接触でも指を離せば閉じる`() {
    down(fromEdge = true)

    assertTrue(detector.onUp())
  }

  @Test
  fun `1回の接触で閉じる知らせは解放の後に残らない`() {
    down()
    detector.onUp()

    assertFalse(detector.onUp())
  }
}