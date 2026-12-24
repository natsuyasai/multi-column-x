package com.natsuyasai.multicolumnx.swipe

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.natsuyasai.multicolumnx.AppBridge
import com.natsuyasai.multicolumnx.util.UiThread
import com.natsuyasai.multicolumnx.util.cssPxToPx

/**
 * スワイプバーのネイティブオーバーレイ（[SwipeBarOverlayView]）の生成・更新・撤去。
 * オーバーレイは初回の [setSwipeBarOverlay] 呼び出し時に生成する。UI スレッドからのみアクセスする。
 *
 * @param contentRoot 画面全体（content）の FrameLayout。Activity の初期化後でないと取れないため、呼び出し時に取得する
 * @param isDestroyed 画面が破棄済みか
 * @param cssScale メイン UI の CSS px を px へ変換する倍率。UI スレッドで呼び出す
 * @param restoreOverlayOrder View の重なり順の不変条件を復元する（MainActivity が保持する）
 */
class SwipeBarController(
  private val context: Context,
  private val contentRoot: () -> FrameLayout,
  private val isDestroyed: () -> Boolean,
  private val uiThread: UiThread,
  private val restoreOverlayOrder: () -> Unit,
  private val cssScale: () -> Float,
) {
  private var swipeBarOverlay: SwipeBarOverlayView? = null

  // スワイプバーのネイティブオーバーレイを更新する。yDp はカラム WebView と同じ座標系
  // （mobileColumnLayout と同じ計算元）の絶対座標。Gravity.BOTTOM 等の相対配置は使わない
  // （IME表示・回転でカラムとズレるため。詳細は plan.md「設計上の重要な決定 (A)」参照）。
  // opacity<=0 のときは呼び出し側（Rust/React）が visible=false を渡し、View.GONE にして
  // タッチも完全にカラム側へ通す想定（透明でもタッチを吸収する View.alpha の事故防止）。
  fun setSwipeBarOverlay(
    visible: Boolean,
    yDp: Int,
    heightDp: Int,
    opacityPercent: Int,
    darkTheme: Boolean,
  ) {
    uiThread.runOnUiThread {
      if (isDestroyed()) return@runOnUiThread
      val scale = cssScale()
      val overlay =
        swipeBarOverlay ?: SwipeBarOverlayView(
          context,
          onNavigate = { direction -> AppBridge.onSwipeNavigate(direction) },
          onDoubleTap = { AppBridge.onSwipeDoubleTap() },
        ).also { view ->
          view.onProgress = { direction -> AppBridge.onSwipeProgress(direction ?: "") }
          contentRoot().addView(
            view,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, cssPxToPx(heightDp, scale)),
          )
          swipeBarOverlay = view
        }

      (overlay.layoutParams as? FrameLayout.LayoutParams)?.let { params ->
        params.height = cssPxToPx(heightDp, scale)
        params.topMargin = cssPxToPx(yDp, scale)
        overlay.layoutParams = params
      }
      overlay.alpha = opacityPercent / 100f
      overlay.setDarkTheme(darkTheme)
      overlay.visibility = if (visible) View.VISIBLE else View.GONE
      overlay.requestLayout()

      restoreOverlayOrder()
    }
  }

  // スワイプによるカラム遷移が実際に確定したときの視覚フラッシュ演出をトリガーする。
  // React 側の navigateColumn が実際に遷移を決定したときのみ呼ばれる想定（自前で判定しない。
  // 詳細は plan.md「設計上の重要な決定 (B)」参照）。
  fun setSwipeBarFlash(direction: String) {
    uiThread.runOnUiThread {
      swipeBarOverlay?.flashSwitching(direction)
    }
  }

  /** オーバーレイを最前面へ動かす（[restoreOverlayOrder] の一部）。 */
  fun bringToFront() {
    swipeBarOverlay?.bringToFront()
  }

  /** オーバーレイを画面から外して忘れる（メイン UI 異常終了の案内を出すとき）。 */
  fun remove() {
    swipeBarOverlay?.let { (it.parent as? ViewGroup)?.removeView(it) }
    swipeBarOverlay = null
  }
}