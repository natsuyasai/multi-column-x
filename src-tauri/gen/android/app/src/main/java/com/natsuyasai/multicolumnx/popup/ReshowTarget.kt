package com.natsuyasai.multicolumnx.popup

/** 投稿画面をもう一度開くときに使う画面。 */
enum class ReshowTarget {
  /** 退避中の画面を再表示する。 */
  STASHED,

  /** すでに表示中の画面を最前面へ出す。 */
  SHOWN,

  /** 使える画面が無い（Rust が新しく作る）。 */
  NONE,
}

/**
 * [id] の投稿画面をもう一度開くときに使う画面を決める。
 * 投稿ボタンを続けて押すと、1 回目の画面を表示した後に 2 回目が届く。表示中のものを「無い」と答えると、
 * Rust が 2 つ目を作ってしまう。
 */
fun reshowTarget(
  id: String,
  shownIds: List<String>,
  stashedId: String?,
): ReshowTarget =
  when (id) {
    stashedId -> ReshowTarget.STASHED
    in shownIds -> ReshowTarget.SHOWN
    else -> ReshowTarget.NONE
  }