package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * すべての WebViewClient が描画プロセスの異常終了（onRenderProcessGone）を処理し、
 * 常に true を返すことの契約テスト。
 *
 * onRenderProcessGone の既定は false で、落ちた描画プロセスを使う WebView のうち 1 つでも
 * true を返さないとアプリごと終了する。宣言ごとに判定するため、1 ファイルに複数あっても漏れない。
 */
class RenderProcessGoneContractTest {
  private val sourceRoot = File("src/main/java")

  private fun kotlinSources(): List<File> {
    assertTrue("${sourceRoot.path} が見つかりません", sourceRoot.exists())
    return sourceRoot
      .walkTopDown()
      .filter { it.isFile && it.extension == "kt" }
      .filterNot { file -> file.invariantSeparatorsPath.split("/").contains("generated") }
      .toList()
  }

  private class Client(
    val file: String,
    val line: Int,
    val body: String,
  )

  private val clientHeader = Regex(""":\s*WebViewClient\s*\(\s*\)\s*\{""")

  private fun clients(): List<Client> =
    kotlinSources().flatMap { file ->
      val code = SourceText.mask(file.readText())
      clientHeader.findAll(code).map { m ->
        val open = m.range.last
        Client(
          file = file.name,
          line = code.substring(0, m.range.first).count { it == '\n' } + 1,
          body = code.substring(open, SourceText.matchingEnd(code, open)),
        )
      }
    }

  private val handlerHeader = Regex("""override\s+fun\s+onRenderProcessGone\s*\([^)]*\)\s*:\s*Boolean\s*\{""")

  @Test
  fun `すべてのWebViewClientがonRenderProcessGoneを実装し常にtrueを返す`() {
    val all = clients()
    assertTrue("WebViewClient の宣言を検出できません（検出数 ${all.size}）", all.size >= 3)
    for (client in all) {
      val where = "${client.file}:${client.line}"
      val handler = handlerHeader.find(client.body)
      assertTrue("$where の WebViewClient に onRenderProcessGone の override がありません", handler != null)
      val open = handler!!.range.last
      val handlerBody = client.body.substring(open + 1, SourceText.matchingEnd(client.body, open) - 1)
      assertTrue("$where の onRenderProcessGone が false を返す経路を持ちます", !Regex("""return\s+false""").containsMatchIn(handlerBody))
      assertTrue("$where の onRenderProcessGone が return true で終わりません", handlerBody.trimEnd().endsWith("return true"))
    }
  }
}