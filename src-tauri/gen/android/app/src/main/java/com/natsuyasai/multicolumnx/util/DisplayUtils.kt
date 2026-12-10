package com.natsuyasai.multicolumnx.util

import android.content.Context

/** dp を px へ変換する（小数は切り捨て）。 */
fun Context.dpToPx(dp: Int): Int = (dp * resources.displayMetrics.density).toInt()