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
}
