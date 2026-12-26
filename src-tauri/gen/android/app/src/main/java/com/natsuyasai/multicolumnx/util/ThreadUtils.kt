package com.natsuyasai.multicolumnx.util

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

private const val UI_WAIT_TIMEOUT_MS = 5000L

/**
 * [runner] に渡した [action] の完了を待つ。[timeoutMs] 以内に終わらなければ [TimeoutException]。
 *
 * 時間切れのとき、まだ始まっていない [action] は取り消す（失敗を返した後で画面だけが出るのを防ぐ）。
 * すでに始まっていれば取り消せないため、もう一度 [timeoutMs] だけ待つ。
 * [cancelOnTimeout] を false にすると、時間切れでも取り消さず、待つのをやめて戻る（例外にしない）。
 * 後から必ず実行されるため失敗ではない。WebView の破棄など、行われないと残り続ける処理に使う。
 */
fun runSyncOnThread(
  runner: (Runnable) -> Unit,
  timeoutMs: Long = UI_WAIT_TIMEOUT_MS,
  cancelOnTimeout: Boolean = true,
  action: () -> Unit,
) {
  val latch = CountDownLatch(1)
  // 実行する側と取り消す側のうち、先に true にしたほうが勝つ
  val claimed = AtomicBoolean(false)
  runner(
    Runnable {
      if (!claimed.compareAndSet(false, true)) return@Runnable
      try {
        action()
      } finally {
        latch.countDown()
      }
    },
  )
  if (latch.await(timeoutMs, TimeUnit.MILLISECONDS) || !cancelOnTimeout) return
  val alreadyStarted = !claimed.compareAndSet(false, true)
  if (alreadyStarted && latch.await(timeoutMs, TimeUnit.MILLISECONDS)) return
  throw TimeoutException("action did not finish within ${timeoutMs}ms")
}