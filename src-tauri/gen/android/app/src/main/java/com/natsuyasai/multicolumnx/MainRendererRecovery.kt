package com.natsuyasai.multicolumnx

/** 落ちた時刻の履歴。画面（Activity）の作り直しをまたいで残すため、プロセス内に持つ。UI スレッドからのみ操作する。 */
object MainRendererGoneHistory {
  val times = ArrayDeque<Long>()
}

/**
 * メイン UI の描画プロセスが落ちたとき、画面の作り直し・前面に戻るまでの保留・案内の表示を決める。
 * Android に依存しない。UI スレッドからのみ呼ぶこと。
 */
class MainRendererRecovery(
  private val now: () -> Long,
  private val history: ArrayDeque<Long>,
  private val windowMs: Long = 30_000,
  private val maxRecreates: Int = 3,
) {
  enum class Action { RECREATE, DEFER, GIVE_UP, NONE }

  /** 案内を出したか。出した後は作り直さない。 */
  var gaveUp = false
    private set

  // 背面で落ちて、前面に戻るまで作り直しを待っているか
  private var pending = false

  /**
   * メイン UI の描画プロセスが落ちた。前面に戻るまで待った回も、落ちた時点で数える。
   * 経過が [windowMs] を超えた回は捨て（ちょうど [windowMs] の回は数える）、今回を足した回数が
   * [maxRecreates] を超えたら作り直しをやめる。
   */
  fun onRendererGone(foreground: Boolean): Action {
    val current = now()
    while (history.isNotEmpty() && current - history.first() > windowMs) history.removeFirst()
    history.addLast(current)
    if (gaveUp) return Action.NONE
    if (history.size > maxRecreates) {
      pending = false
      gaveUp = true
      return Action.GIVE_UP
    }
    if (foreground) return Action.RECREATE
    pending = true
    return Action.DEFER
  }

  /** 前面に戻った。作り直しを待っていたら、1 回だけ作り直す。 */
  fun onForeground(): Action {
    if (!pending || gaveUp) return Action.NONE
    pending = false
    return Action.RECREATE
  }

  /** 案内が出ているときは、戻る操作でアプリを終了する。 */
  fun backAction(): Boolean = gaveUp
}