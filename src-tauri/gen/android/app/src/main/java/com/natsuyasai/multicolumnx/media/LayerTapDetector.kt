package com.natsuyasai.multicolumnx.media

import kotlin.math.hypot

/**
 * 重ね表示への接触が「指を動かさない短いタップ」かを判定する。
 * 重ね表示が受けていない接触（開いたときの長押しの指の残り）は、タップにしない。
 */
class LayerTapDetector(
  private val slopPx: Float,
  private val maxTapMs: Long = 500,
) {
  private var active = false
  private var tappable = false
  private var downX = 0f
  private var downY = 0f
  private var downAt = 0L

  fun onDown(
    x: Float,
    y: Float,
    now: Long,
  ) {
    active = true
    tappable = true
    downX = x
    downY = y
    downAt = now
  }

  /** 2 本目以降の指が置かれた。 */
  fun onPointerDown() {
    tappable = false
  }

  /** 移動が slop を超えていれば true。 */
  fun onMove(
    x: Float,
    y: Float,
  ): Boolean {
    if (!active) return false
    val exceeded = hypot(x - downX, y - downY) > slopPx
    if (exceeded) tappable = false
    return exceeded
  }

  /** 指が離れた。短いタップなら true。 */
  fun onUp(now: Long): Boolean {
    val tapped = active && tappable && now - downAt < maxTapMs
    active = false
    return tapped
  }

  fun onCancel() {
    active = false
  }
}