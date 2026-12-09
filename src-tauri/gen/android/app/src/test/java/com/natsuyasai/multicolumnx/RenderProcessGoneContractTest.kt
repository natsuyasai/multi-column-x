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
  private val backslash = 92.toChar()

  private fun kotlinSources(): List<File> {
    assertTrue("${sourceRoot.path} が見つかりません", sourceRoot.exists())
    return sourceRoot
      .walkTopDown()
      .filter { it.isFile && it.extension == "kt" }
      .filterNot { file -> file.invariantSeparatorsPath.split("/").contains("generated") }
      .toList()
  }

  /** コメントと文字列・文字リテラルの中身を空白に置き換える（長さと改行は保つ）。 */
  private fun mask(src: String): String {
    val out = StringBuilder(src)
    var i = 0

    fun blank(
      from: Int,
      to: Int,
    ) {
      for (k in from until to) if (out[k] != '\n') out[k] = ' '
    }
    while (i < src.length) {
      when {
        src.startsWith("//", i) -> {
          val end = src.indexOf('\n', i).let { if (it < 0) src.length else it }
          blank(i, end)
          i = end
        }
        src.startsWith("/*", i) -> {
          val end = src.indexOf("*/", i + 2).let { if (it < 0) src.length else it + 2 }
          blank(i, end)
          i = end
        }
        src.startsWith("\"\"\"", i) -> {
          val end = src.indexOf("\"\"\"", i + 3).let { if (it < 0) src.length else it + 3 }
          blank(i, end)
          i = end
        }
        src[i] == '"' || src[i] == '\'' -> {
          val quote = src[i]
          var j = i + 1
          while (j < src.length && src[j] != quote && src[j] != '\n') {
            if (src[j] == backslash) j++
            j++
          }
          val end = minOf(j + 1, src.length)
          blank(i, end)
          i = end
        }
        else -> i++
      }
    }
    return out.toString()
  }

  /** open の位置の `{` に対応する `}` の次の位置を返す。 */
  private fun matchingEnd(
    code: String,
    open: Int,
  ): Int {
    var depth = 0
    for (k in open until code.length) {
      when (code[k]) {
        '{' -> depth++
        '}' -> {
          depth--
          if (depth == 0) return k + 1
        }
      }
    }
    error("閉じ括弧が見つかりません")
  }

  private class Client(
    val file: String,
    val line: Int,
    val body: String,
  )

  private val clientHeader = Regex(""":\s*WebViewClient\s*\(\s*\)\s*\{""")

  private fun clients(): List<Client> =
    kotlinSources().flatMap { file ->
      val code = mask(file.readText())
      clientHeader.findAll(code).map { m ->
        val open = m.range.last
        Client(
          file = file.name,
          line = code.substring(0, m.range.first).count { it == '\n' } + 1,
          body = code.substring(open, matchingEnd(code, open)),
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
      val handlerBody = client.body.substring(open + 1, matchingEnd(client.body, open) - 1)
      assertTrue("$where の onRenderProcessGone が false を返す経路を持ちます", !Regex("""return\s+false""").containsMatchIn(handlerBody))
      assertTrue("$where の onRenderProcessGone が return true で終わりません", handlerBody.trimEnd().endsWith("return true"))
    }
  }
}