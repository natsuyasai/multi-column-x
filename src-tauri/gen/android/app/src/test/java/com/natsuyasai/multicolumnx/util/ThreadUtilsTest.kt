package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger

/**
 * runSyncOnThread（CountDownLatch + runner コールバックで action の完了を待つ純粋ロジック）のテスト。
 * runner を差し替えることで実行スレッドを制御し、フレームワーク非依存で検証する。
 */
class ThreadUtilsTest {
  @Test
  fun `runnerがRunnableを即時実行するとactionが1回実行される`() {
    val counter = AtomicInteger(0)

    runSyncOnThread(
      runner = { it.run() },
      action = { counter.incrementAndGet() },
    )

    assertEquals(1, counter.get())
  }

  @Test
  fun `action内で例外が投げられてもfinallyでlatchが下りてブロックせず返る`() {
    var thrown = false

    try {
      runSyncOnThread(
        runner = { it.run() },
        action = { throw RuntimeException("boom") },
      )
    } catch (e: RuntimeException) {
      // runner 即時実行のため例外は呼び出し元まで伝播する。
      // ここで捕捉できる時点で latch が下りメソッドが返っていることを確認できる。
      thrown = true
      assertEquals("boom", e.message)
    }

    assertTrue("action の例外が呼び出し元へ伝播するはず", thrown)
  }

  @Test
  fun `runnerを別スレッドで実行してもactionが実行されメソッドが返る`() {
    val counter = AtomicInteger(0)

    runSyncOnThread(
      runner = { Thread { it.run() }.start() },
      action = { counter.incrementAndGet() },
    )

    // latch.await で別スレッドの action 完了を待ってから返るため、必ず1回実行済み。
    assertEquals(1, counter.get())
  }

  @Test
  fun `時間内に始まらないと例外になり後から実行されない`() {
    val counter = AtomicInteger(0)
    var queued: Runnable? = null
    assertThrows(TimeoutException::class.java) {
      runSyncOnThread(runner = { queued = it }, timeoutMs = 10) { counter.incrementAndGet() }
    }
    queued?.run()
    assertEquals(0, counter.get())
  }

  @Test
  fun `取り消さない指定なら時間切れの後でも実行される`() {
    val counter = AtomicInteger(0)
    var queued: Runnable? = null
    assertThrows(TimeoutException::class.java) {
      runSyncOnThread(runner = { queued = it }, timeoutMs = 10, cancelOnTimeout = false) { counter.incrementAndGet() }
    }
    queued?.run()
    assertEquals(1, counter.get())
  }

  @Test
  fun `始まっている処理は時間切れになってももう一度だけ待つ`() {
    val counter = AtomicInteger(0)
    runSyncOnThread(runner = { Thread(it).apply { start() }.join(20) }, timeoutMs = 300) {
      Thread.sleep(450)
      counter.incrementAndGet()
    }
    assertEquals(1, counter.get())
  }

  @Test
  fun `WebViewを破棄または退避する処理は時間切れでも取り消さない`() {
    val root = "src/main/java/com/natsuyasai/multicolumnx/"
    val sources = listOf("column/ColumnWebViewManager.kt", "popup/PopupWebViewManager.kt").associateWith { File(root + it).readText() }
    for ((path, name) in listOf(
      "column/ColumnWebViewManager.kt" to "removeColumnWebView",
      "popup/PopupWebViewManager.kt" to "removePopupWebView",
      "popup/PopupWebViewManager.kt" to "hidePopupWebView",
    )) {
      val body = sources.getValue(path).substringAfter("fun $name(").substringBefore("\n  }")
      assertTrue("$name は cancelOnTimeout = false", body.contains("runOnUiThreadSync(cancelOnTimeout = false)"))
    }
  }
}