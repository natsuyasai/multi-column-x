package com.natsuyasai.multicolumnx.popup

import org.junit.Assert.assertEquals
import org.junit.Test

class PopupHelperSlotTest {
  private class Helper(
    val name: String,
  )

  private val deferred = mutableListOf<() -> Unit>()
  private val destroyed = mutableListOf<String>()
  private val slot =
    PopupHelperSlot<Helper>(
      defer = { deferred.add(it) },
      destroy = { destroyed.add(it.name) },
    )

  private fun runDeferred() {
    val tasks = deferred.toList()
    deferred.clear()
    tasks.forEach { it() }
  }

  @Test
  fun `リンクの行き先を受け取った補助画面は1回だけ破棄される`() {
    val helper = Helper("a")
    slot.replace(helper)

    slot.finish(helper)
    assertEquals("次の処理に回すまでは破棄されない", emptyList<String>(), destroyed)
    slot.finish(helper)
    runDeferred()

    assertEquals(listOf("a"), destroyed)
  }

  @Test
  fun `行き先が届かないまま次のリンクを開くと前の補助画面が破棄される`() {
    val first = Helper("a")
    val second = Helper("b")
    slot.replace(first)

    slot.replace(second)
    assertEquals("次の処理に回すまでは破棄されない", emptyList<String>(), destroyed)
    runDeferred()

    assertEquals(listOf("a"), destroyed)
    slot.finish(second)
    runDeferred()
    assertEquals("新しい補助画面は行き先を受け取るまで残る", listOf("a", "b"), destroyed)
  }

  @Test
  fun `前の補助画面に遅れて行き先が届いても新しい補助画面は破棄されない`() {
    val first = Helper("a")
    val second = Helper("b")
    slot.replace(first)
    slot.replace(second)
    runDeferred()

    slot.finish(first)
    runDeferred()

    assertEquals("前の補助画面が重ねて破棄されない", listOf("a"), destroyed)
    slot.finish(second)
    runDeferred()
    assertEquals("新しい補助画面は残っていて、行き先を受け取れば破棄される", listOf("a", "b"), destroyed)
  }

  @Test
  fun `描画プロセスが落ちて破棄された補助画面は重ねて破棄されない`() {
    val crashed = Helper("a")
    val next = Helper("b")
    slot.replace(crashed)
    slot.forget(crashed)

    slot.replace(next)
    runDeferred()

    assertEquals("落ちた補助画面は slot からは破棄されない", emptyList<String>(), destroyed)
    slot.finish(crashed)
    runDeferred()
    assertEquals(emptyList<String>(), destroyed)
  }

  @Test
  fun `画面の破棄で覚えている補助画面はその場で1回だけ破棄される`() {
    val helper = Helper("a")
    slot.replace(helper)

    slot.clear()
    assertEquals("次の処理に回さずその場で破棄される", listOf("a"), destroyed)
    slot.clear()
    slot.finish(helper)
    runDeferred()

    assertEquals("破棄済みなので重ねて破棄されない", listOf("a"), destroyed)
  }

  @Test
  fun `次の処理に回した補助画面は画面の破棄で重ねて破棄されない`() {
    val helper = Helper("a")
    slot.replace(helper)
    slot.finish(helper)

    slot.clear()
    runDeferred()

    assertEquals("次の処理に回した分だけが破棄される", listOf("a"), destroyed)
  }
}