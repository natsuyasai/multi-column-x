package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * メイン UI から届く CSS px の配置値が、メイン WebView の実際の倍率で px に変換されることの契約テスト。
 */
class CssPxScaleContractTest {
  private val root = "src/main/java/com/natsuyasai/multicolumnx"

  private fun maskedCode(path: String): String {
    val file = File("$root/$path")
    assertTrue("${file.path} が見つかりません", file.exists())
    return SourceText.mask(file.readText())
  }

  private fun mainActivity(): String = maskedCode("MainActivity.kt")

  /** `name(` の呼び出しの引数部分（対応する閉じ丸括弧まで）を返す。 */
  private fun arguments(
    code: String,
    name: String,
  ): String {
    val m = Regex("""\b$name\s*\(""").find(code)
    assertTrue("$name の生成が見つかりません", m != null)
    var depth = 0
    for (k in m!!.range.last until code.length) {
      when (code[k]) {
        '(' -> depth++
        ')' -> {
          depth--
          if (depth == 0) return code.substring(m.range.last + 1, k)
        }
      }
    }
    error("$name の閉じ括弧が見つかりません")
  }

  private fun assertConvertsWithCssScale(path: String) {
    val code = maskedCode(path)
    assertTrue("$path が dpToPx を使っています", !code.contains("dpToPx"))
    assertTrue("$path が cssPxToPx を使っていません", code.contains("cssPxToPx"))
  }

  @Test
  fun `カラムWebViewの配置値はCSSpxとして換算する`() {
    assertConvertsWithCssScale("column/ColumnWebViewManager.kt")
  }

  @Test
  fun `スワイプバーの配置値はCSSpxとして換算する`() {
    assertConvertsWithCssScale("swipe/SwipeBarController.kt")
  }

  @Test
  fun `カラムとスワイプバーには同じ取得元の倍率を渡す`() {
    val cssScale = Regex("""\bcssScale\s*=\s*\{\s*mainCssScale\(\)\s*\}""")
    for (name in listOf("ColumnWebViewManager", "SwipeBarController")) {
      assertTrue(
        "$name の生成に cssScale = { mainCssScale() } がありません",
        cssScale.containsMatchIn(arguments(mainActivity(), name)),
      )
    }
  }

  @Test
  fun `倍率はメインWebViewの実際の倍率を使いdensityを予備にする`() {
    val expected =
      Regex(
        """fun\s+mainCssScale\(\)\s*:\s*Float\s*=\s*cssPxScale\(\s*mainWebView\?\.scale\s*,""" +
          """\s*resources\.displayMetrics\.density\s*,?\s*\)""",
      )
    assertTrue("mainCssScale が見つからないか取得元が違います", expected.containsMatchIn(mainActivity()))
  }
}