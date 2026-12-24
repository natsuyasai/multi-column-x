package com.natsuyasai.multicolumnx.util

/**
 * メイン UI の CSS px を px へ変換するときの倍率を返す。
 * [webViewScale]（メイン WebView の実際の倍率）が有限の正の値ならそれを、使えないときは [density] を返す。
 */
fun cssPxScale(
  webViewScale: Float?,
  density: Float,
): Float = webViewScale?.takeIf { it.isFinite() && it > 0f } ?: density

/** CSS px を [scale] 倍して px へ変換する（小数は切り捨て）。 */
fun cssPxToPx(
  cssPx: Int,
  scale: Float,
): Int = (cssPx * scale).toInt()