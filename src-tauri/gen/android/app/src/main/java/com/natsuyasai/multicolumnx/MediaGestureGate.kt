package com.natsuyasai.multicolumnx

/**
 * 拡大表示の要求が、本当に長押し中の指から来たかをネイティブの指の記録で確かめる。
 * ページのスクリプトだけでは画面を覆えないようにする。UI スレッドからだけ使う。
 * 時刻は MotionEvent.eventTime（uptimeMillis）で渡す。
 */
class MediaGestureGate {
  private class Press(
    val downAt: Long,
    val rawX: Float,
    val rawY: Float,
  ) {
    var releasedAt: Long? = null
    var multiTouch = false
  }

  private val presses = HashMap<String, Press>()

  /** viewId の WebView に最初の指が置かれた。ほかの WebView に指があれば、2 本指とみなす。 */
  fun onDown(
    viewId: String,
    now: Long,
    rawX: Float,
    rawY: Float,
  ) {
    val press = Press(now, rawX, rawY)
    presses.forEach { (id, other) ->
      if (id != viewId && other.releasedAt == null && now - other.downAt < STALE_PRESS_MS) {
        other.multiTouch = true
        press.multiTouch = true
      }
    }
    presses[viewId] = press
  }

  /** 同じ WebView に 2 本目以降の指が置かれた。 */
  fun onPointerDown(viewId: String) {
    presses[viewId]?.multiTouch = true
  }

  /** 指が離れた、または操作が取り消された。 */
  fun onUp(
    viewId: String,
    now: Long,
  ) {
    val press = presses[viewId] ?: return
    if (press.releasedAt == null) press.releasedAt = now
  }

  fun forget(viewId: String) {
    presses.remove(viewId)
  }

  /** viewId からの要求を受け付けてよいか。長押し中か、長押しを終えた直後の 1 本指の場合だけ true。 */
  fun accepts(
    viewId: String,
    now: Long,
  ): Boolean {
    val press = presses[viewId] ?: return false
    if (press.multiTouch) return false
    val releasedAt = press.releasedAt ?: return now - press.downAt in MIN_HOLD_MS..MAX_PRESS_MS
    return releasedAt - press.downAt >= MIN_HOLD_MS && now - releasedAt <= RELEASE_GRACE_MS
  }

  /** viewId の WebView に指が乗っているか。 */
  fun isPressing(viewId: String): Boolean = presses[viewId]?.let { it.releasedAt == null } ?: false

  /** 指を置いた画面座標。メニューの位置に使う（ページの申告する座標は使わない）。 */
  fun anchor(viewId: String): Pair<Float, Float>? = presses[viewId]?.let { it.rawX to it.rawY }

  companion object {
    /** 要求を受け付ける最短の押下時間（システムの長押しより短い値）。 */
    const val MIN_HOLD_MS = 300L

    /** これより長く押したままの接触からの要求は受け付けない。 */
    const val MAX_PRESS_MS = 5000L

    /** 指を離した後に要求を受け付ける時間。 */
    const val RELEASE_GRACE_MS = 1000L

    /** 離した記録が無くても、これより古い接触は 2 本指の判定に数えない。 */
    const val STALE_PRESS_MS = 10_000L
  }
}