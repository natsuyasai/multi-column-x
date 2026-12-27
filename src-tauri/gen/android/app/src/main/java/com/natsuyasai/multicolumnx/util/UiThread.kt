package com.natsuyasai.multicolumnx.util

import android.app.Activity

/** UI スレッドで処理を実行する窓口。Activity を直接持たない分離先クラスへ渡す。 */
interface UiThread {
  /** UI スレッドで実行する。すでに UI スレッドなら即座に実行する。 */
  fun runOnUiThread(action: () -> Unit)

  /**
   * UI スレッドで実行し、完了を待つ（JNI スレッドから UI 操作を同期するとき用）。
   * 時間内に終わらなければ TimeoutException。JNI から呼ばれた処理では、Rust 側でエラーになる。
   * [cancelOnTimeout] は [runSyncOnThread] を参照。
   */
  fun runOnUiThreadSync(
    cancelOnTimeout: Boolean = true,
    action: () -> Unit,
  )
}

class ActivityUiThread(
  private val activity: Activity,
) : UiThread {
  override fun runOnUiThread(action: () -> Unit) {
    activity.runOnUiThread { action() }
  }

  override fun runOnUiThreadSync(
    cancelOnTimeout: Boolean,
    action: () -> Unit,
  ) {
    runSyncOnThread({ activity.runOnUiThread(it) }, cancelOnTimeout = cancelOnTimeout, action = action)
  }
}