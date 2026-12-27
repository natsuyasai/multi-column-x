package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 利用者が選んだ保存先を、切り詰めモード（"wt"）で開くことの契約テスト。
 * 省略時の "w" は切り詰めが保証されず、既存のより長いファイルへ上書きすると末尾が残りうる。
 */
class OutputStreamModeContractTest {
  @Test
  fun `保存先はすべて切り詰めモードで開く`() {
    val calls =
      File("src/main/java")
        .walkTopDown()
        .filter { it.isFile && it.extension == "kt" }
        .flatMap { file -> Regex("""openOutputStream\(([^)]*)\)""").findAll(file.readText()).map { file.name to it.groupValues[1] } }
        .toList()
    assertTrue("openOutputStream の呼び出しが見つかる想定", calls.isNotEmpty())
    assertEquals("モードが \"wt\" でない呼び出し", emptyList<Any>(), calls.filterNot { it.second.endsWith(", \"wt\"") })
  }
}