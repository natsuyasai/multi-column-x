package com.natsuyasai.multicolumnx.column

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ColumnRendererRecoveryTest {
  private val requested = mutableListOf<String>()
  private val recovery = ColumnRendererRecovery { requested.add(it) }

  @Test
  fun `前面でカラムの描画プロセスが落ちたとき落ちたカラムの作り直しがすぐに要求される`() {
    recovery.onForeground()

    recovery.onRendererGone("column-a")
    recovery.onRendererGone("column-b")

    assertEquals(listOf("column-a", "column-b"), requested)
  }

  @Test
  fun `バックグラウンドでカラムの描画プロセスが落ちたとき前面に戻るまで作り直しを要求しない`() {
    recovery.onForeground()
    recovery.onBackground()

    recovery.onRendererGone("column-a")

    assertTrue(requested.isEmpty())
  }

  @Test
  fun `起動直後で前面に出る前に落ちたカラムも前面になるまで要求しない`() {
    recovery.onRendererGone("column-a")

    assertTrue(requested.isEmpty())
  }

  @Test
  fun `バックグラウンドで落ちたカラムは前面に戻ったとき1回だけ作り直しが要求される`() {
    recovery.onForeground()
    recovery.onBackground()
    recovery.onRendererGone("column-a")

    recovery.onForeground()
    recovery.onBackground()
    recovery.onForeground()

    assertEquals(listOf("column-a"), requested)
  }

  @Test
  fun `バックグラウンドで同じカラムが複数回落ちても前面に戻ったとき1回だけ要求される`() {
    recovery.onBackground()
    recovery.onRendererGone("column-a")
    recovery.onRendererGone("column-a")

    recovery.onForeground()

    assertEquals(listOf("column-a"), requested)
  }

  @Test
  fun `保留中に削除されたカラムは前面に戻っても作り直しが要求されない`() {
    recovery.onBackground()
    recovery.onRendererGone("column-a")
    recovery.onRendererGone("column-b")

    recovery.forget("column-a")
    recovery.onForeground()

    assertEquals(listOf("column-b"), requested)
  }

  @Test
  fun `前面に戻った通知の途中で別のカラムが落ちても二重に要求されない`() {
    val reentrant = mutableListOf<String>()
    lateinit var self: ColumnRendererRecovery
    self =
      ColumnRendererRecovery { label ->
        reentrant.add(label)
        if (label == "column-a") self.onRendererGone("column-b")
      }
    self.onBackground()
    self.onRendererGone("column-a")

    self.onForeground()

    assertEquals(listOf("column-a", "column-b"), reentrant)
  }
}