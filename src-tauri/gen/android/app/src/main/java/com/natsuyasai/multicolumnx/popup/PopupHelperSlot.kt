package com.natsuyasai.multicolumnx.popup

/**
 * 新しいウィンドウ用の補助 WebView を 1 つだけ覚え、不要になったら破棄する。UI スレッド専用。
 *
 * 破棄はコールバックの中で直接行わず [defer] で UI スレッドの次の処理に回す。
 * 行き先を受け取るコールバックの途中で WebView を破棄しないため。
 * 行き先が届かないまま次が作られたときに前のものを破棄するので、残る補助 WebView は最大 1 つ。
 * 同一性は参照（===）で比べる。
 */
class PopupHelperSlot<T : Any>(
  private val defer: (() -> Unit) -> Unit,
  private val destroy: (T) -> Unit,
) {
  private var current: T? = null

  /** 新しい補助 WebView を覚える。前のものが残っていれば破棄する。 */
  fun replace(helper: T) {
    val previous = current
    current = helper
    if (previous != null) defer { destroy(previous) }
  }

  /** 行き先を受け取った。覚えているものと同じときだけ破棄する（入れ替わり済み・破棄済みなら何もしない）。 */
  fun finish(helper: T) {
    if (current !== helper) return
    current = null
    defer { destroy(helper) }
  }

  /** 描画プロセスの異常終了で別経路で破棄済み。覚えているものと同じなら参照を消すだけ。 */
  fun forget(helper: T) {
    if (current === helper) current = null
  }

  /** 覚えているものを取り出し、その場で破棄する（画面の破棄用。defer しない）。無ければ何もしない。 */
  fun clear() {
    val helper = current ?: return
    current = null
    destroy(helper)
  }
}