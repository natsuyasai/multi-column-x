package com.natsuyasai.multicolumnx.media

/**
 * 長押しメニューの外に触れた接触で、メニューを閉じるかを判定する。タップは指を離した時、
 * スクロールは [slopPx] を超えて動いた時点で閉じる。画面の端から始まった接触はシステムの戻る
 * ジェスチャーになりうるため、移動と取り消しでは閉じない（ここで閉じると、続く戻る操作が
 * 下の画面に効いてしまう）。
 */
class MenuDismissDetector(
  slopPx: Float,
) {
  private val tap = LayerTapDetector(slopPx)
  private var touching = false
  private var fromEdge = false

  fun onDown(
    x: Float,
    y: Float,
    startsAtEdge: Boolean,
  ) {
    touching = true
    fromEdge = startsAtEdge
    tap.onDown(x, y, 0)
  }

  /** 閉じるなら true。 */
  fun onMove(
    x: Float,
    y: Float,
  ): Boolean = tap.onMove(x, y) && !fromEdge

  /** 指が離れた。閉じるなら true。 */
  fun onUp(): Boolean = finish()

  /** 接触が取り消された。閉じるなら true。 */
  fun onCancel(): Boolean {
    val closes = finish()
    return closes && !fromEdge
  }

  private fun finish(): Boolean {
    val wasTouching = touching
    touching = false
    tap.onCancel()
    return wasTouching
  }
}