package com.natsuyasai.multicolumnx.util

import android.app.Activity

/** UI スレッドで処理を実行する窓口。Activity を直接持たない分離先クラスへ渡す。 */
interface UiThread {
  /** UI スレッドで実行する。すでに UI スレッドなら即座に実行する。 */
  fun runOnUiThread(action: () -> Unit)

  /** UI スレッドで実行し、完了を待つ（JNI スレッドから UI 操作を同期するとき用）。 */
  fun runOnUiThreadSync(action: () -> Unit)
}

class ActivityUiThread(
  private val activity: Activity,
) : UiThread {
  override fun runOnUiThread(action: () -> Unit) {
    activity.runOnUiThread { action() }
  }

  override fun runOnUiThreadSync(action: () -> Unit) {
    runSyncOnThread({ activity.runOnUiThread(it) }, action)
  }
}