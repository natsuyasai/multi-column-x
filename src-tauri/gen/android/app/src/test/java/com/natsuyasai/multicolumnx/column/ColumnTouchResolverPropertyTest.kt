package com.natsuyasai.multicolumnx.column

import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test

/**
 * ColumnTouchResolver（カラムへの指の操作による切り替え判定）に対するプロパティベーステスト。
 * 複数カラムの操作の並び・指の位置・端の幅をランダムに変えても、通知に関する不変条件が保たれることを確認する。
 */
class ColumnTouchResolverPropertyTest {
  private sealed class Op {
    abstract val columnId: String

    data class Down(
      override val columnId: String,
      val activeColumnId: String?,
      val x: Float,
      val width: Int,
      val leftEdge: Int,
      val rightEdge: Int,
    ) : Op()

    data class Up(
      override val columnId: String,
    ) : Op()

    data class Cancel(
      override val columnId: String,
    ) : Op()

    data class Forget(
      override val columnId: String,
    ) : Op()
  }

  private fun ColumnTouchResolver.apply(op: Op): String? =
    when (op) {
      is Op.Down -> onDown(op.columnId, op.activeColumnId, op.x, op.width, op.leftEdge, op.rightEdge)
      is Op.Up -> onUp(op.columnId)
      is Op.Cancel -> null.also { onCancel(op.columnId) }
      is Op.Forget -> null.also { forget(op.columnId) }
    }

  private val columnArb = Arb.element(COLUMNS)

  private val downArb: Arb<Op.Down> =
    arbitrary {
      val width = Arb.int(1..2000).bind()
      Op.Down(
        columnId = columnArb.bind(),
        activeColumnId = Arb.element(COLUMNS + null).bind(),
        x = Arb.int(-10..width + 10).bind().toFloat(),
        width = width,
        leftEdge = Arb.int(0..width).bind(),
        rightEdge = Arb.int(0..width).bind(),
      )
    }

  private val opArb: Arb<Op> =
    arbitrary {
      when (Arb.int(0..3).bind()) {
        0 -> downArb.bind()
        1 -> Op.Up(columnArb.bind())
        2 -> Op.Cancel(columnArb.bind())
        else -> Op.Forget(columnArb.bind())
      }
    }

  private val opsArb = Arb.list(opArb, 0..30)

  /** 左右どちらかの端の領域に指を置く操作。選択中カラムは別のカラムか未選択にする。 */
  private val edgeDownArb: Arb<Op.Down> =
    arbitrary {
      val columnId = columnArb.bind()
      val width = Arb.int(2..2000).bind()
      val edge = Arb.int(1..width / 2).bind()
      val offset = Arb.int(0 until edge).bind()
      val x = if (Arb.int(0..1).bind() == 0) offset else width - edge + offset
      Op.Down(
        columnId = columnId,
        activeColumnId = Arb.element(COLUMNS.filter { it != columnId } + null).bind(),
        x = x.toFloat(),
        width = width,
        leftEdge = edge,
        rightEdge = edge,
      )
    }

  /** 進行中の操作を無くして、次の onDown が必ず操作の持ち主になる状態にする。 */
  private fun ColumnTouchResolver.releaseAll() = COLUMNS.forEach { forget(it) }

  @Test
  fun `任意の操作列で指を置いたときに返るのはそのカラムだけで選択中カラムは返らない`() {
    runBlocking {
      forAll(opsArb) { ops ->
        val resolver = ColumnTouchResolver()
        ops.all { op ->
          val result = resolver.apply(op)
          op !is Op.Down || result == null || (result == op.columnId && result != op.activeColumnId)
        }
      }
    }
  }

  @Test
  fun `端の領域で始めて取り消された操作はその後に指を離しても通知されない`() {
    runBlocking {
      forAll(opsArb, edgeDownArb, opsArb, opsArb) { prefix, down, during, after ->
        val resolver = ColumnTouchResolver()
        prefix.forEach { resolver.apply(it) }
        resolver.releaseAll()
        val deferred = resolver.apply(down) == null
        // 取り消しまでの間に触れる 2 本目の指（別のカラム）
        during.filter { it.columnId != down.columnId }.forEach { resolver.apply(it) }
        resolver.onCancel(down.columnId)
        // 同じカラムに指を置き直さない限り、何が起きても通知されない
        val laterResults =
          after
            .filterNot { it is Op.Down && it.columnId == down.columnId }
            .filter { it !is Op.Up || it.columnId == down.columnId }
            .map { resolver.apply(it) }
            .filter { it == down.columnId }
        deferred && laterResults.isEmpty() && resolver.onUp(down.columnId) == null
      }
    }
  }

  @Test
  fun `1つの指の操作で指を置いてから離すか取り消すまでの通知は高々1回`() {
    runBlocking {
      forAll(opsArb, downArb, opsArb, Arb.int(0..2)) { prefix, down, during, end ->
        val resolver = ColumnTouchResolver()
        prefix.forEach { resolver.apply(it) }
        resolver.releaseAll()
        val columnId = down.columnId
        val notified = mutableListOf<String?>()
        notified.add(resolver.apply(down))
        // 操作中に触れる 2 本目の指（別のカラム）は通知を起こさない
        during.filter { it.columnId != columnId }.forEach { notified.add(resolver.apply(it)) }
        when (end) {
          0 -> notified.add(resolver.onUp(columnId))
          1 -> resolver.onCancel(columnId)
          else -> resolver.forget(columnId)
        }
        // 操作が終わった後にもう一度指を離しても通知されない
        notified.add(resolver.onUp(columnId))
        notified.filterNotNull().size <= 1
      }
    }
  }

  private companion object {
    val COLUMNS = listOf("column-a", "column-b", "column-c", "column-d")
  }
}