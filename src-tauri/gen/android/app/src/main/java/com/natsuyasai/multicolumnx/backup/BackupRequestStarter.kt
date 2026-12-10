package com.natsuyasai.multicolumnx.backup

/**
 * バックアップの書き出し・読み込みで、ファイル選択の画面を開く処理を安全に行う。
 * UI スレッドから呼ぶ前提で、Android には依存しない（テスト可能にするため）。
 *
 * 画面（Activity）の作り直しと要求が重なると、破棄済みの画面でランチャーを起動して
 * 例外になり、アプリが落ちる。起動できないときは「保留中の要求」を元に戻し、
 * Rust の待受を解放するために interrupted を 1 回だけ通知する。
 */
class BackupRequestStarter(
  private val isAlive: () -> Boolean,
  private val notify: (status: String, detail: String) -> Unit,
  private val onError: (String, Exception?) -> Unit,
) {
  fun start(
    setPending: () -> Unit,
    clearPending: () -> Unit,
    launch: () -> Unit,
  ) {
    if (!isAlive()) {
      clearPending()
      notify(INTERRUPTED, "")
      return
    }
    setPending()
    try {
      launch()
    } catch (e: Exception) {
      clearPending()
      notify(INTERRUPTED, "")
      onError("backup request: failed to launch file dialog: ${e.message}", e)
    }
  }

  private companion object {
    const val INTERRUPTED = "interrupted"
  }
}