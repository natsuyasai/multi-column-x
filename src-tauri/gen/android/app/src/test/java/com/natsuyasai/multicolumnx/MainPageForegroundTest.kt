package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class MainPageForegroundTest {
  @Test
  fun `前面の通知スクリプトは画面側の入口へtrueを渡し未登録や例外でも落ちない`() {
    val script = mainPageForegroundScript(true)
    assertTrue(script.contains("window.__mcxSetAppForeground(true)"))
    assertTrue(script.contains("if(window.__mcxSetAppForeground)"))
    assertTrue(script.contains("catch(e){}"))
    assertEquals(false, script.contains("\n"))
  }

  @Test
  fun `背面の通知スクリプトは画面側の入口へfalseを渡す`() {
    assertTrue(mainPageForegroundScript(false).contains("window.__mcxSetAppForeground(false)"))
  }

  @Test
  fun `onPauseとonResumeがメイン画面へ背面と前面を通知する`() {
    val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())

    fun body(name: String): String {
      val m = Regex("""\bfun\s+$name\s*\([^)]*\)\s*\{""").find(source)!!
      val open = m.range.last
      return source.substring(open + 1, SourceText.matchingEnd(source, open) - 1)
    }
    val pause = body("onPause")
    assertTrue(pause.contains("mainWebView?.evaluateJavascript(mainPageForegroundScript(false), null)"))
    assertTrue(pause.indexOf("mainPageForegroundScript(false)") < pause.indexOf("super.onPause()"))
    val resume = body("onResume")
    assertTrue(resume.contains("mainWebView?.evaluateJavascript(mainPageForegroundScript(true), null)"))
    assertTrue(resume.indexOf("recreate()") < resume.indexOf("mainPageForegroundScript(true)"))
  }
}