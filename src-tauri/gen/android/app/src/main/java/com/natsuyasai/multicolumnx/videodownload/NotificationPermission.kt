package com.natsuyasai.multicolumnx.videodownload

import android.os.Build

/** 通知の許可の画面を出す必要があるか。Android 13 以降で未許可のときだけ出す。 */
internal fun shouldRequestNotificationPermission(
  sdkInt: Int,
  granted: Boolean,
): Boolean = sdkInt >= Build.VERSION_CODES.TIRAMISU && !granted