package com.natsuyasai.multicolumnx.popup

import org.junit.Assert.assertEquals
import org.junit.Test

/** 投稿画面をもう一度開くときに、退避中・表示中のどちらの画面を使うかの判定。 */
class ReshowTargetTest {
  @Test
  fun `表示中の投稿画面をもう一度開くとその画面を使う`() {
    assertEquals(ReshowTarget.SHOWN, reshowTarget("compose-1", listOf("popup-1", "compose-1"), stashedId = null))
  }

  @Test
  fun `退避中の投稿画面は再表示する`() {
    assertEquals(ReshowTarget.STASHED, reshowTarget("compose-1", listOf("popup-1"), stashedId = "compose-1"))
  }

  @Test
  fun `どちらにも無ければ新しく作らせる`() {
    assertEquals(ReshowTarget.NONE, reshowTarget("compose-1", listOf("popup-1"), stashedId = "compose-2"))
    assertEquals(ReshowTarget.NONE, reshowTarget("compose-1", emptyList(), stashedId = null))
  }
}