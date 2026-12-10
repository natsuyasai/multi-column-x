package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * ProGuard / R8 の keep ルールに書いたクラス名が実在することを保証する契約テスト。
 *
 * keep 対象のクラス名が実在しなくても R8 はエラーにせず静かに難読化するため、
 * リリースビルドでだけ実行時に落ちる。パッケージ移動などでの書き忘れをここで検出する。
 */
class ProguardRulesContractTest {
  private val fqcnPattern = Regex("""com\.natsuyasai\.multicolumnx(?:\.[a-z][A-Za-z0-9_]*)*\.[A-Z][A-Za-z0-9_]*""")
  private val packagePattern = Regex("""(?m)^package\s+([\w.]+)""")

  /** ソース中の `package` 宣言と `class` / `object` 宣言から、実在する完全修飾名の集合を作る。 */
  private fun declaredClasses(): Set<String> =
    File("src/main/java")
      .walkTopDown()
      .filter { it.isFile && it.extension == "kt" }
      .flatMap { file ->
        val text = file.readText()
        val pkg = packagePattern.find(text)?.groupValues?.get(1) ?: return@flatMap emptySequence<String>()
        Regex("""\b(?:class|object)\s+([A-Z][A-Za-z0-9_]*)""")
          .findAll(text)
          .map { "$pkg.${it.groupValues[1]}" }
      }.toSet()

  @Test
  fun `ProGuardのkeep対象クラスはすべてソースに存在する`() {
    val rules = File("proguard-rules.pro").readLines().filterNot { it.trimStart().startsWith("#") }
    val referenced =
      rules
        .flatMap { line -> fqcnPattern.findAll(line).map { it.value }.toList() }
        .toSet()
    assertTrue("keep 対象のクラス名が 1 件も見つかりません", referenced.isNotEmpty())

    val declared = declaredClasses()
    val missing = referenced.filterNot { it in declared }
    assertTrue("proguard-rules.pro の keep 対象がソースに存在しません: $missing", missing.isEmpty())
  }

  /** keep ルールの 1 行（`public void name(java.lang.String, int);`）から、戻り値の型・名前・引数の数を取り出す。 */
  private class KeptMethod(
    val returnType: String,
    val name: String,
    val paramCount: Int,
  )

  private fun keptMainActivityMethods(): List<KeptMethod> {
    val text = File("proguard-rules.pro").readLines().filterNot { it.trimStart().startsWith("#") }.joinToString("\n")
    val block =
      Regex("""-keepclassmembers\s+class\s+com\.natsuyasai\.multicolumnx\.MainActivity\s*\{([^}]*)\}""")
        .find(text)
        ?.groupValues
        ?.get(1) ?: error("MainActivity の keep ルールが見つかりません")
    return Regex("""public\s+(\S+)\s+(\w+)\(([^)]*)\)\s*;""")
      .findAll(block)
      .map { m ->
        val params = m.groupValues[3].trim()
        KeptMethod(m.groupValues[1], m.groupValues[2], if (params.isEmpty()) 0 else params.split(",").size)
      }.toList()
  }

  @Test
  fun `Rustから呼ばれるMainActivityのメソッドはkeep対象と同じ名前と引数の数と戻り値で実在する`() {
    val kept = keptMainActivityMethods()
    assertTrue("keep 対象のメソッドが 27 件見つかる想定（検出 ${kept.size}）", kept.size == 27)
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())
    val kotlinType = mapOf("void" to "Unit", "boolean" to "Boolean", "java.lang.String" to "String")
    for (method in kept) {
      val header = Regex("""(?<![\w.])fun\s+${method.name}\s*\(""").findAll(source).toList()
      assertTrue("MainActivity に fun ${method.name}( が 1 つだけある想定（検出 ${header.size}）", header.size == 1)
      val open = header.single().range.last
      var depth = 0
      var close = open
      while (close < source.length) {
        if (source[close] == '(') depth++
        if (source[close] == ')') {
          depth--
          if (depth == 0) break
        }
        close++
      }
      val params = source.substring(open + 1, close).trim().trimEnd(',')
      val count = if (params.isEmpty()) 0 else params.split(",").size
      assertTrue("${method.name} の引数の数が keep ルールと一致する（keep=${method.paramCount}, 実装=$count）", count == method.paramCount)
      val after = source.substring(close + 1, minOf(source.length, close + 40)).trimStart()
      val declared = if (after.startsWith(":")) after.removePrefix(":").trimStart().takeWhile { it.isLetterOrDigit() } else "Unit"
      assertTrue(
        "${method.name} の戻り値が keep ルールと一致する（keep=${method.returnType}, 実装=$declared）",
        declared == kotlinType.getValue(method.returnType),
      )
    }
  }
}