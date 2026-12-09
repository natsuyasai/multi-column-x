package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** MainActivity のバックアップ要求が BackupRequestStarter を UI スレッドの中で使うことの契約テスト。 */
class BackupRequestContractTest {
  private val source by lazy {
    val file = File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt")
    assertTrue("${file.path} が見つかりません", file.exists())
    file.readText()
  }

  // 関数の開始位置から対応する閉じ括弧までの本体を取り出す。
  private fun bodyOf(functionName: String): String {
    val start = source.indexOf("fun $functionName(")
    assertTrue("$functionName が見つかりません", start >= 0)
    val open = source.indexOf('{', source.indexOf(')', start))
    var depth = 0
    for (i in open until source.length) {
      when (source[i]) {
        '{' -> depth++
        '}' -> {
          depth--
          if (depth == 0) return source.substring(open, i + 1)
        }
      }
    }
    error("$functionName の本体が閉じていません")
  }

  private fun assertStartsInsideRunOnUiThread(functionName: String) {
    val body = bodyOf(functionName)
    val run = body.indexOf("runOnUiThread {")
    val starter = body.indexOf("backupRequestStarter.start(")
    assertTrue("$functionName は runOnUiThread を使う", run >= 0)
    assertTrue("$functionName は BackupRequestStarter を使う", starter > run)
    assertTrue("$functionName は runOnUiThread の中で launcher を直接起動しない", !body.substring(0, starter).contains("Launcher.launch("))
  }

  @Test
  fun `startBackupExportはrunOnUiThreadの中でBackupRequestStarterを使う`() {
    assertStartsInsideRunOnUiThread("startBackupExport")
  }

  @Test
  fun `startBackupImportはrunOnUiThreadの中でBackupRequestStarterを使う`() {
    assertStartsInsideRunOnUiThread("startBackupImport")
  }
}