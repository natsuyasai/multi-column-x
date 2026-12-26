package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.SourceText
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 文書の開始時に全フレームで動くスクリプトを、トップフレームに限る包み方。 */
class TopFrameScriptTest {
  @Test
  fun `トップフレームでないときは本体より前に抜ける`() {
    val wrapped = topFrameOnly("window.a = 1;")
    val guard = wrapped.indexOf("if (window.top !== window) return;")
    assertTrue("判定がある", guard >= 0)
    assertTrue("本体は判定より後", wrapped.indexOf("window.a = 1;") > guard)
  }

  @Test
  fun `本体が行コメントで終わっても閉じ括弧がコメントにならない`() {
    val closing = topFrameOnly("window.a = 1; // end").lines().last()
    assertTrue("閉じは独立した行にある: $closing", closing.startsWith("})"))
  }

  @Test
  fun `カラムとポップアップのinit scriptはトップフレームに限って登録する`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/web/WebViewFactory.kt").readText())
    assertTrue(Regex("""addDocumentStartJavaScript\(\s*wv,\s*topFrameOnly\(initScript\)""").containsMatchIn(source))
  }
}