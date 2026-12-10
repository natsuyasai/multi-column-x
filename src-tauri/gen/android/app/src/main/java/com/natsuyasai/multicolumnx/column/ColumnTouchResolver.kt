package com.natsuyasai.multicolumnx.column

/**
 * カラム WebView への指の操作から、「選択中カラムの切り替え」を通知するかを判定するロジック。
 *
 * MotionEvent や Android View に依存させず、数値だけで判定できる形に切り出す
 * （[SwipeGestureResolver] と同じ流儀）。全カラムで 1 インスタンスを共有し、UI スレッドからのみ呼ぶこと。
 *
 * 2 本目の指は別の View へ ACTION_DOWN として届くため、進行中の操作を持つカラム（owner）を保持し、
 * 操作が終わるまで他のカラムの指は無視する。
 * 端の領域（システムの戻るジェスチャー領域）で始まった操作は、戻るジェスチャーとして
 * 取り消される可能性があるため、指を離すまで通知を保留する。
 */
class ColumnTouchResolver {
  private var owner: String? = null
  private var deferred = false

  /**
   * 指を置いたときの判定。
   *
   * @param columnId 指を置いたカラム
   * @param activeColumnId 選択中のカラム（無ければ null）
   * @param xInWindow ウィンドウ左端からの指の位置（px）
   * @param windowWidth ウィンドウの幅（px）
   * @param leftEdgePx 左端の領域の幅（px。0 なら端の領域なし）
   * @param rightEdgePx 右端の領域の幅（px。0 なら端の領域なし）
   * @return この時点で切り替えを通知するカラム。通知しないなら null
   */
  fun onDown(
    columnId: String,
    activeColumnId: String?,
    xInWindow: Float,
    windowWidth: Int,
    leftEdgePx: Int,
    rightEdgePx: Int,
  ): String? {
    if (owner != null && owner != columnId) return null
    owner = columnId
    deferred = false
    if (columnId == activeColumnId) return null
    if (xInWindow < leftEdgePx || xInWindow >= windowWidth - rightEdgePx) {
      deferred = true
      return null
    }
    return columnId
  }

  /** 指を離したときの判定。保留していた切り替えがあれば、通知するカラムを返す。 */
  fun onUp(columnId: String): String? {
    if (owner != columnId) return null
    val notify = if (deferred) columnId else null
    clear()
    return notify
  }

  /** 指の操作が取り消されたとき。保留していた切り替えは通知しない。 */
  fun onCancel(columnId: String) {
    if (owner == columnId) clear()
  }

  /** カラムを削除するとき。そのカラムの操作が進行中なら破棄する。 */
  fun forget(columnId: String) {
    if (owner == columnId) clear()
  }

  private fun clear() {
    owner = null
    deferred = false
  }
}