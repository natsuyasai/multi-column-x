package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class MainUiFontScaleTest {
  @Test
  fun `読み込みの最初にスクリプトを実行できない端末では何もしない`() {
    assertNull(mainUiFontScalePlan(supported = false, fontScale = 1.3f, isDebug = false))
  }

  @Test
  fun `端末の文字サイズが正しくないときは何もしない`() {
    val invalid = listOf(0f, -1f, Float.NaN, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY)
    for (value in invalid) {
      assertNull("fontScale=$value", mainUiFontScalePlan(supported = true, fontScale = value, isDebug = false))
    }
  }

  @Test
  fun `実行できる端末では文字の拡大を100パーセントに固定して端末の文字サイズを渡す`() {
    val plan = mainUiFontScalePlan(supported = true, fontScale = 1.3f, isDebug = false)
    assertNotNull(plan)
    assertEquals(100, plan!!.textZoom)
    assertEquals("window.__mcxDeviceFontScale=1.3;", plan.script)
  }

  @Test
  fun `端末の言語が小数点にコンマを使う言語でも端末の文字サイズは小数点で渡される`() {
    val original = Locale.getDefault()
    try {
      for (locale in listOf(Locale.GERMANY, Locale.FRANCE, Locale.forLanguageTag("ru-RU"))) {
        Locale.setDefault(locale)
        val plan = mainUiFontScalePlan(supported = true, fontScale = 1.3f, isDebug = false)
        assertEquals("locale=$locale", "window.__mcxDeviceFontScale=1.3;", plan!!.script)
      }
    } finally {
      Locale.setDefault(original)
    }
  }

  @Test
  fun `端末の文字サイズが整数でも数値として渡される`() {
    val plan = mainUiFontScalePlan(supported = true, fontScale = 1f, isDebug = false)
    assertEquals("window.__mcxDeviceFontScale=1.0;", plan!!.script)
  }

  @Test
  fun `リリースビルドでは端末の文字サイズをアプリの画面のオリジンにだけ渡す`() {
    assertEquals(setOf("http://tauri.localhost"), mainUiScriptOrigins(isDebug = false))
    val plan = mainUiFontScalePlan(supported = true, fontScale = 1.3f, isDebug = false)
    assertEquals(setOf("http://tauri.localhost"), plan!!.origins)
  }

  @Test
  fun `デバッグビルドでは開発サーバーの画面にも端末の文字サイズを渡す`() {
    assertEquals(setOf("*"), mainUiScriptOrigins(isDebug = true))
    val plan = mainUiFontScalePlan(supported = true, fontScale = 1.3f, isDebug = true)
    assertEquals(setOf("*"), plan!!.origins)
  }
}