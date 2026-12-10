package com.natsuyasai.multicolumnx

import com.natsuyasai.multicolumnx.MainRendererRecovery.Action
import io.kotest.property.Arb
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.list
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test

class MainRendererRecoveryPropertyTest {
  private val foregrounds: Arb<List<Boolean>> = Arb.list(Arb.boolean(), 4..12)

  @Test
  fun `短い間隔で落ち続けると前面か背面かによらず4回目以降は案内になる`() {
    runBlocking {
      forAll(foregrounds) { sequence ->
        var clock = 0L
        val recovery = MainRendererRecovery({ clock }, ArrayDeque())
        sequence
          .mapIndexed { index, foreground ->
            clock = index * 1_000L
            recovery.onRendererGone(foreground)
          }.withIndex()
          .all { (index, action) ->
            when {
              index < 3 -> action == Action.RECREATE || action == Action.DEFER
              index == 3 -> action == Action.GIVE_UP
              else -> action == Action.NONE
            }
          } &&
          recovery.gaveUp
      }
    }
  }

  @Test
  fun `前面に戻って作り直すのは保留1回につき1回だけ`() {
    runBlocking {
      forAll(Arb.list(Arb.boolean(), 1..20)) { sequence ->
        // 間隔を十分に空けて、上限に達しない列にする
        var clock = 0L
        val recovery = MainRendererRecovery({ clock }, ArrayDeque())
        var deferred = 0
        var recreatedOnForeground = 0
        for (goneInBackground in sequence) {
          clock += 60_000L
          if (goneInBackground) {
            if (recovery.onRendererGone(foreground = false) == Action.DEFER) deferred++
          }
          // 前面に戻るたびに最大 1 回
          repeat(2) { if (recovery.onForeground() == Action.RECREATE) recreatedOnForeground++ }
        }
        recreatedOnForeground == deferred
      }
    }
  }
}