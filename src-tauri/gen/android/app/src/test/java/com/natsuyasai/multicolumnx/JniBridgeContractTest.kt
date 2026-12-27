package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Rust（android_bridge.rs）が文字列で指定する JNI のメソッドと、Kotlin・ProGuard の keep の一致を保証する契約テスト。
 *
 * 名前やシグネチャがずれてもコンパイルは通り、実行時の NoSuchMethodError / UnsatisfiedLinkError で初めて分かる。
 */
class JniBridgeContractTest {
  private val sourceRoot = "src/main/java/com/natsuyasai/multicolumnx/"
  private val rust = File("../../../src/android_bridge.rs").readText()

  private val kotlinTypes =
    mapOf(
      "Unit" to "V",
      "Boolean" to "Z",
      "Int" to "I",
      "Long" to "J",
      "Float" to "F",
      "Double" to "D",
      "String" to "Ljava/lang/String;",
      "WryActivity" to "Lcom/natsuyasai/multicolumnx/WryActivity;",
    )

  private val keepTypes =
    mapOf(
      "void" to "V",
      "boolean" to "Z",
      "int" to "I",
      "long" to "J",
      "float" to "F",
      "double" to "D",
      "java.lang.String" to "Ljava/lang/String;",
    )

  private fun signature(
    params: List<String>,
    returnType: String,
    types: Map<String, String>,
  ): String {
    fun convert(type: String) = types[type] ?: error("JNI の型に変換できない型: $type")
    return params.joinToString("", "(", ")") { convert(it) } + convert(returnType)
  }

  /** Rust が呼び出す MainActivity のメソッド（名前とシグネチャ）。 */
  private fun calledFromRust(): Set<Pair<String, String>> {
    // 例外の内容を取り出す toString の呼び出しは、MainActivity のメソッドではない
    val callSites = Regex("""\.call_method\((?!\s*&throwable,)""").findAll(rust).count()
    val literal =
      Regex("""\.call_method\(\s*[\w.()]+,\s*"(\w+)",\s*"([^"]+)"""")
        .findAll(rust)
        .map { it.groupValues[1] to it.groupValues[2] }
        .toList()
    // 名前を引数で受け取る呼び出しは call_activity_bool の 1 か所だけ
    assertEquals("名前とシグネチャを読み取れない call_method がある", callSites - 1, literal.size)
    val bools = Regex("""call_activity_bool\("(\w+)"\)""").findAll(rust).map { it.groupValues[1] to "()Z" }.toList()
    assertTrue("call_activity_bool の呼び出しが見つかる想定", bools.isNotEmpty())
    return (literal + bools).toSet()
  }

  /** ソースの `fun name(…): T`（1 つだけ見つかる想定）から JNI のシグネチャを作る。 */
  private fun kotlinSignature(
    source: String,
    name: String,
  ): String {
    val found =
      Regex("""(?<![\w.])fun\s+$name\s*\(([^)]*)\)\s*(?::\s*([\w.]+))?""")
        .findAll(source)
        .toList()
    assertEquals("Kotlin に fun $name( が 1 つだけある想定", 1, found.size)
    val params =
      found
        .single()
        .groupValues[1]
        .split(",")
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .map { it.substringAfter(":").trim().removeSuffix("?") }
    return signature(params, found.single().groupValues[2].ifEmpty { "Unit" }, kotlinTypes)
  }

  private fun keptMethods(): Set<Pair<String, String>> {
    val rules = File("proguard-rules.pro").readLines().filterNot { it.trimStart().startsWith("#") }.joinToString("\n")
    val block =
      Regex("""-keepclassmembers\s+class\s+com\.natsuyasai\.multicolumnx\.MainActivity\s*\{([^}]*)\}""")
        .find(rules)
        ?.groupValues
        ?.get(1) ?: error("MainActivity の keep ルールが見つかりません")
    return Regex("""public\s+(\S+)\s+(\w+)\(([^)]*)\)\s*;""")
      .findAll(block)
      .map { m ->
        val params =
          m.groupValues[3]
            .split(",")
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        m.groupValues[2] to signature(params, m.groupValues[1], keepTypes)
      }.toSet()
  }

  @Test
  fun `Rustが呼ぶメソッドの名前とシグネチャはMainActivityと一致する`() {
    val source = SourceText.mask(File("${sourceRoot}MainActivity.kt").readText())
    for ((name, expected) in calledFromRust()) {
      assertEquals("$name のシグネチャ", expected, kotlinSignature(source, name))
    }
  }

  @Test
  fun `Rustが呼ぶメソッドとProGuardのkeep対象は過不足なく一致する`() {
    val called = calledFromRust()
    val kept = keptMethods()
    assertEquals("keep されていないメソッド", emptySet<Any>(), called - kept)
    assertEquals("Rust から呼ばれない keep 対象", emptySet<Any>(), kept - called)
  }

  @Test
  fun `AppBridgeのexternal関数とRustのJNI関数は名前と引数と戻り値が一致する`() {
    val rustTypes =
      mapOf(
        "JString" to "Ljava/lang/String;",
        "JObject" to "Lcom/natsuyasai/multicolumnx/WryActivity;",
        "i32" to "I",
        "jni::sys::jint" to "I",
        "jni::sys::jlong" to "J",
        "jni::sys::jboolean" to "Z",
        "()" to "V",
      )
    val native =
      Regex("""fn\s+Java_com_natsuyasai_multicolumnx_AppBridge_(\w+)\s*<[^>]*>\s*\(([^)]*)\)\s*(?:->\s*([\w:]+)\s*)?\{""")
        .findAll(rust)
        .associate { m ->
          val params =
            m.groupValues[2]
              .split(",")
              .map { it.trim() }
              .filter { it.isNotEmpty() }
              .drop(2) // JNIEnv と JClass
              .map { it.substringAfter(":").trim().substringBefore("<") }
          m.groupValues[1] to signature(params, m.groupValues[3].ifEmpty { "()" }, rustTypes)
        }
    assertEquals("読み取れない JNI 関数がある", Regex("""fn\s+Java_""").findAll(rust).count(), native.size)

    val source = SourceText.mask(File("${sourceRoot}AppBridge.kt").readText())
    val externals =
      Regex("""external\s+fun\s+(\w+)""")
        .findAll(source)
        .map { it.groupValues[1] }
        .associateWith { kotlinSignature(source, it) }
    assertTrue("external fun が見つかる想定", externals.isNotEmpty())
    assertEquals(externals, native)
  }
}