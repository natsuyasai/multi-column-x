package com.natsuyasai.multicolumnx

import java.util.Locale

/**
 * メイン UI の WebView に対する文字サイズの扱い。
 *
 * WebView は端末の文字サイズを textZoom としてページの全文字に掛けるため、そのままだと
 * アプリ UI の倍率（html の font-size）と二重に拡大される。メイン UI だけ textZoom を 100% に固定し、
 * 端末の文字サイズ（Configuration.fontScale）は document-start のスクリプトで
 * `window.__mcxDeviceFontScale` として渡す。固定と受け渡しは必ず対で行う。
 */
data class MainUiFontScalePlan(
  val textZoom: Int,
  val script: String,
  val origins: Set<String>,
)

private const val MAIN_UI_ORIGIN = "http://tauri.localhost"

/** 端末の文字サイズを渡すスクリプトを実行させるオリジン。デバッグビルドは開発サーバーの URL が固定できないため全オリジン。 */
fun mainUiScriptOrigins(isDebug: Boolean): Set<String> = if (isDebug) setOf("*") else setOf(MAIN_UI_ORIGIN)

/**
 * 固定と受け渡しの計画を返す。どちらも行わない場合（document-start スクリプト非対応、または倍率が不正）は null。
 */
fun mainUiFontScalePlan(
  supported: Boolean,
  fontScale: Float,
  isDebug: Boolean,
): MainUiFontScalePlan? {
  if (!supported || !fontScale.isFinite() || fontScale <= 0f) return null
  return MainUiFontScalePlan(
    textZoom = 100,
    script = String.format(Locale.ROOT, "window.__mcxDeviceFontScale=%s;", fontScale),
    origins = mainUiScriptOrigins(isDebug),
  )
}