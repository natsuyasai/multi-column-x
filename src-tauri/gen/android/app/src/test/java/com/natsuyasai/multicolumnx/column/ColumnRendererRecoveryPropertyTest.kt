package com.natsuyasai.multicolumnx.column

import io.kotest.property.Arb
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.list
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test

class ColumnRendererRecoveryPropertyTest {
  private sealed class Op {
    data class Gone(
      val label: String,
    ) : Op()

    data class Forget(
      val label: String,
    ) : Op()

    object Foreground : Op()

    object Background : Op()
  }

  private val labels = listOf("column-a", "column-b", "column-c")

  private val ops: Arb<Op> =
    Arb.element(
      labels.map { Op.Gone(it) } +
        labels.map { Op.Forget(it) } +
        listOf(Op.Foreground, Op.Background),
    )

  /** 操作列を流し、通知のたびに [onNotify] へ（前面か、前回の通知以降に死亡があったか、forget されていないか）を渡す。 */
  private fun run(
    sequence: List<Op>,
    onNotify: (foreground: Boolean, goneSinceLastNotify: Boolean, notForgotten: Boolean) -> Unit,
  ) {
    var foreground = false
    val goneSinceNotify = mutableMapOf<String, Boolean>()
    val alive = mutableMapOf<String, Boolean>()
    val recovery =
      ColumnRendererRecovery { label ->
        onNotify(foreground, goneSinceNotify[label] == true, alive[label] == true)
        goneSinceNotify[label] = false
      }
    for (op in sequence) {
      when (op) {
        is Op.Gone -> {
          goneSinceNotify[op.label] = true
          alive[op.label] = true
          recovery.onRendererGone(op.label)
        }
        is Op.Forget -> {
          alive[op.label] = false
          recovery.forget(op.label)
        }
        Op.Foreground -> {
          foreground = true
          recovery.onForeground()
        }
        Op.Background -> {
          foreground = false
          recovery.onBackground()
        }
      }
    }
  }

  @Test
  fun `任意の操作列で同じ死亡が2回通知されない`() {
    runBlocking {
      forAll(Arb.list(ops, 0..40)) { sequence ->
        var ok = true
        run(sequence) { _, goneSinceLastNotify, _ -> if (!goneSinceLastNotify) ok = false }
        ok
      }
    }
  }

  @Test
  fun `任意の操作列で背面中は通知されない`() {
    runBlocking {
      forAll(Arb.list(ops, 0..40)) { sequence ->
        var ok = true
        run(sequence) { foreground, _, _ -> if (!foreground) ok = false }
        ok
      }
    }
  }

  @Test
  fun `任意の操作列でforget後は通知されない`() {
    runBlocking {
      forAll(Arb.list(ops, 0..40)) { sequence ->
        var ok = true
        run(sequence) { _, _, notForgotten -> if (!notForgotten) ok = false }
        ok
      }
    }
  }
}