package com.natsuyasai.multicolumnx.media

import android.content.res.Configuration

/** 画面の向きと大きさ。これが変わったら重ね表示を閉じる（テーマだけの変化では閉じない）。 */
data class ScreenShape(
  val orientation: Int,
  val screenWidthDp: Int,
  val screenHeightDp: Int,
  val smallestScreenWidthDp: Int,
) {
  companion object {
    fun of(configuration: Configuration): ScreenShape =
      ScreenShape(
        configuration.orientation,
        configuration.screenWidthDp,
        configuration.screenHeightDp,
        configuration.smallestScreenWidthDp,
      )
  }
}