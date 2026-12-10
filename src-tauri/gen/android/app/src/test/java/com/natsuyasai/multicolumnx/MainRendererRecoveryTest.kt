package com.natsuyasai.multicolumnx

import com.natsuyasai.multicolumnx.MainRendererRecovery.Action
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MainRendererRecoveryTest {
  private var clock = 0L
  private val history = ArrayDeque<Long>()
  private val recovery = MainRendererRecovery({ clock }, history)

  private fun dropOnce(
    at: Long,
    foreground: Boolean = true,
  ): Action {
    clock = at
    return recovery.onRendererGone(foreground)
  }

  @Test
  fun `前面でメイン UI の描画プロセスが落ちると画面を作り直す`() {
    assertEquals(Action.RECREATE, dropOnce(1_000))
  }

  @Test
  fun `直近に落ちた回数が3回未満なら前面ではそのつど作り直す`() {
    assertEquals(Action.RECREATE, dropOnce(1_000))
    assertEquals(Action.RECREATE, dropOnce(2_000))
    assertEquals(Action.RECREATE, dropOnce(3_000))
  }

  @Test
  fun `バックグラウンドで落ちたときは落ちた時点では作り直さない`() {
    assertEquals(Action.DEFER, dropOnce(1_000, foreground = false))
  }

  @Test
  fun `バックグラウンドで落ちて前面に戻ったときに作り直しが1回だけ行われる`() {
    dropOnce(1_000, foreground = false)

    assertEquals(Action.RECREATE, recovery.onForeground())
    assertEquals(Action.NONE, recovery.onForeground())
  }

  @Test
  fun `落ちていなければ前面に戻っても何もしない`() {
    assertEquals(Action.NONE, recovery.onForeground())
  }

  @Test
  fun `バックグラウンドで続けて落ちても前面に戻ったときの作り直しは1回だけ`() {
    dropOnce(1_000, foreground = false)
    dropOnce(2_000, foreground = false)

    assertEquals(Action.RECREATE, recovery.onForeground())
    assertEquals(Action.NONE, recovery.onForeground())
  }

  @Test
  fun `30秒以内に4回目が落ちると作り直しをやめて案内を出す`() {
    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)

    assertEquals(Action.GIVE_UP, dropOnce(4_000))
    assertTrue(recovery.gaveUp)
  }

  @Test
  fun `バックグラウンドで落ちた回も数えて4回目で案内を出す`() {
    dropOnce(1_000, foreground = false)
    dropOnce(2_000, foreground = false)
    dropOnce(3_000, foreground = false)

    assertEquals(Action.GIVE_UP, dropOnce(4_000, foreground = false))
  }

  @Test
  fun `最も古い回から30000ms経った4回目は数えて案内を出す`() {
    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)

    assertEquals(Action.GIVE_UP, dropOnce(31_000))
  }

  @Test
  fun `最も古い回から30001ms経った4回目は古い回を捨てて作り直す`() {
    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)

    assertEquals(Action.RECREATE, dropOnce(31_001))
    assertFalse(recovery.gaveUp)
  }

  @Test
  fun `案内を出した後は前面に戻っても作り直さない`() {
    dropOnce(1_000, foreground = false)
    dropOnce(2_000)
    dropOnce(3_000)
    assertEquals(Action.GIVE_UP, dropOnce(4_000))

    assertEquals(Action.NONE, recovery.onForeground())
  }

  @Test
  fun `案内を出した後に落ちても案内のままで作り直さない`() {
    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)
    dropOnce(4_000)

    assertEquals(Action.NONE, dropOnce(5_000))
    assertTrue(recovery.gaveUp)
  }

  @Test
  fun `案内が出ているときだけ戻る操作でアプリを終了する`() {
    assertFalse(recovery.backAction())

    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)
    dropOnce(4_000)

    assertTrue(recovery.backAction())
  }

  @Test
  fun `履歴は判定クラスを作り直しても引き継がれる`() {
    dropOnce(1_000)
    dropOnce(2_000)
    dropOnce(3_000)

    val next = MainRendererRecovery({ clock }, history)
    clock = 4_000

    assertEquals(Action.GIVE_UP, next.onRendererGone(true))
  }
}