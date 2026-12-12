package com.natsuyasai.multicolumnx.column

/**
 * カラムの描画プロセスが落ちたとき、作り直しの要求を出すタイミングを決める。
 * UI スレッドからのみ呼ぶこと。
 *
 * 落ちた WebView の破棄はすぐ行うが、作り直しの要求はアプリが前面にあるときだけ出す。
 * バックグラウンドで全カラムを読み込み直すと、メモリ不足で再び落ちて自動復旧の上限を使い切るため、
 * 背面で落ちたカラムは前面に戻るまで保留する。
 */
class ColumnRendererRecovery(
  private val requestRecreate: (columnLabel: String) -> Unit,
) {
  private var foreground = false
  private val pending = LinkedHashSet<String>()

  /** 前面なら作り直しをすぐ要求し、背面なら前面に戻るまで保留する。 */
  fun onRendererGone(label: String) {
    if (foreground) {
      requestRecreate(label)
    } else {
      pending.add(label)
    }
  }

  /** 前面に戻った。保留中のカラムの作り直しを 1 回ずつ要求する。 */
  fun onForeground() {
    foreground = true
    // 通知の途中で状態が変わっても二重に出さないよう、写し取って空にしてから順に通知する
    val toRecreate = pending.toList()
    pending.clear()
    toRecreate.forEach(requestRecreate)
  }

  fun onBackground() {
    foreground = false
  }

  /** カラムの削除・作成時。保留中の作り直しは不要になる。 */
  fun forget(label: String) {
    pending.remove(label)
  }
}