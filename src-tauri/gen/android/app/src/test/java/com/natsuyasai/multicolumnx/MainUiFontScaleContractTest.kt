package com.natsuyasai.multicolumnx

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class MainUiFontScaleContractTest {
  private val source: String by lazy {
    File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText().replace("\r\n", "\n")
  }

  private val onWebViewCreateBody: String by lazy {
    val start = source.indexOf("override fun onWebViewCreate")
    assertTrue("onWebViewCreate が見つかりません", start >= 0)
    val bodyStart = source.indexOf("{\n", start)
    var depth = 0
    var end = -1
    for (i in bodyStart until source.length) {
      when (source[i]) {
        '{' -> depth++
        '}' -> {
          depth--
          if (depth == 0) {
            end = i
            break
          }
        }
      }
    }
    assertTrue("onWebViewCreate の終わりが見つかりません", end > bodyStart)
    source.substring(bodyStart, end)
  }

  @Test
  fun `onWebViewCreateは実行可否とデバッグビルドかどうかを渡して計画を求める`() {
    assertTrue(onWebViewCreateBody.contains("mainUiFontScalePlan("))
    assertTrue(onWebViewCreateBody.contains("WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)"))
    assertTrue(onWebViewCreateBody.contains("BuildConfig.DEBUG"))
    assertTrue(onWebViewCreateBody.contains("resources.configuration.fontScale"))
  }

  @Test
  fun `onWebViewCreateは全オリジンを許す指定を直接書かない`() {
    assertFalse(onWebViewCreateBody.contains("setOf(\"*\")"))
  }

  @Test
  fun `onWebViewCreateは計画の値でスクリプト登録と文字の拡大の固定を行う`() {
    assertTrue(onWebViewCreateBody.contains("addDocumentStartJavaScript(webView, plan.script, plan.origins)"))
    assertTrue(onWebViewCreateBody.contains("textZoom = plan.textZoom"))
  }
}