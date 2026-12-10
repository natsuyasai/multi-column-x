package com.natsuyasai.multicolumnx.util

/**
 * 画面（Activity）の破棄で、持っている WebView をまとめて画面から外して破棄する。Android に依存しない。
 *
 * 1 つの失敗で残りが破棄されないと WebView が残り続けるため、段階（before / detach / destroy / after）ごとに
 * 個別に例外を処理し、失敗しても次の段階と次の対象へ進む。同じ view は参照（===）で比べて 1 回だけ破棄する。
 */
class WebViewTeardown<T : Any>(
  private val detach: (T) -> Unit,
  private val destroy: (T) -> Unit,
  private val onError: (Exception) -> Unit,
) {
  /** [before] は画面から外す前（破棄前の解除）、[after] は破棄の後（失敗しても呼ぶ）に実行する。 */
  class Target<T : Any>(
    val view: T,
    val before: () -> Unit = {},
    val after: () -> Unit = {},
  )

  fun run(targets: List<Target<T>>) {
    val done = mutableListOf<T>()
    for (target in targets) {
      if (done.any { it === target.view }) continue
      done.add(target.view)
      attempt(target.before)
      attempt { detach(target.view) }
      attempt { destroy(target.view) }
      attempt(target.after)
    }
  }

  private fun attempt(step: () -> Unit) {
    try {
      step()
    } catch (e: Exception) {
      onError(e)
    }
  }
}