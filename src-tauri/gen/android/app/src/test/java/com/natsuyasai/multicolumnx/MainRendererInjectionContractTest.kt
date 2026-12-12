package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * メイン UI（wry の WebView）の描画プロセスの異常終了を処理済みとして扱う差し込みの契約テスト。
 *
 * generated/RustWebViewClient.kt は wry が生成するため直接編集せず、リポジトリ直下の
 * .cargo/config.toml の WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION で onRenderProcessGone を差し込む。
 * CI は cargo を通さずコミット済みの生成物を使うため、設定と生成物の一致をここで検査する。
 */
class MainRendererInjectionContractTest {
  private val configFile = File("../../../../.cargo/config.toml")
  private val generatedFile = File("src/main/java/com/natsuyasai/multicolumnx/generated/RustWebViewClient.kt")

  private fun lf(text: String) = text.replace("\r\n", "\n")

  /** config.toml の WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION の ''' で囲まれた中身（開いた直後の改行は捨てる）。 */
  private fun configuredExtension(): String {
    assertTrue("${configFile.path} が見つかりません", configFile.exists())
    val text = lf(configFile.readText())
    val key = text.indexOf("WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION")
    assertTrue("WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION が設定されていません", key >= 0)
    val open = text.indexOf("'''", key)
    assertTrue("''' の開きがありません", open >= 0)
    val close = text.indexOf("'''", open + 3)
    assertTrue("''' の閉じがありません", close >= 0)
    return text.substring(open + 3, close).removePrefix("\n")
  }

  private fun generated(): String {
    assertTrue("${generatedFile.path} が見つかりません", generatedFile.exists())
    return lf(generatedFile.readText())
  }

  private fun handlerBody(): String {
    val code = SourceText.mask(generated())
    val header = Regex("""override\s+fun\s+onRenderProcessGone\s*\([^)]*\)\s*:\s*Boolean\s*\{""").find(code)
    assertTrue("生成された RustWebViewClient に onRenderProcessGone がありません", header != null)
    val open = header!!.range.last
    return code.substring(open + 1, SourceText.matchingEnd(code, open) - 1)
  }

  @Test
  fun `設定の差し込みが生成された RustWebViewClient に含まれる`() {
    val extension = configuredExtension()
    assertTrue("差し込みの中身が空です", extension.isNotBlank())
    assertTrue("設定の差し込みが生成物に含まれていません。再生成して生成物もコミットしてください", generated().contains(extension))
  }

  @Test
  fun `onRenderProcessGone は例外を受け止め常にtrueを返す`() {
    val body = handlerBody()
    assertTrue("try がありません", Regex("""\btry\s*\{""").containsMatchIn(body))
    assertTrue("catch がありません", Regex("""\bcatch\s*\(""").containsMatchIn(body))
    assertTrue("false を返す経路があります", !Regex("""return\s+false""").containsMatchIn(body))
    assertTrue("return true で終わっていません", body.trimEnd().endsWith("return true"))
  }

  @Test
  fun `onRenderProcessGone は MainActivity の onMainRendererGone を呼ぶ`() {
    assertTrue(handlerBody().contains("onMainRendererGone("))
    val activity = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())
    assertEquals(1, Regex("""\bfun\s+onMainRendererGone\s*\(\s*didCrash\s*:\s*Boolean\s*\)""").findAll(activity).count())
  }
}