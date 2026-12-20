package com.natsuyasai.multicolumnx.videodownload

import android.app.NotificationManager
import android.os.Build
import android.provider.Settings

/**
 * 動画ダウンロードの通知を表示できるか。
 *
 * @param notificationsEnabled アプリの通知が有効か（通知の許可が無い場合・アプリの通知をオフにした場合は false）
 * @param channelImportance 「動画ダウンロード」の通知の種類（チャンネル）の重要度。未作成・Android 8 未満は null
 */
internal fun canShowVideoDownloadNotifications(
  notificationsEnabled: Boolean,
  channelImportance: Int?,
): Boolean = notificationsEnabled && channelImportance != NotificationManager.IMPORTANCE_NONE

/** 端末の設定画面を開く Intent の内容（Android API から切り離し、JVM 単体テストで選択を検証できるようにした値）。 */
internal data class NotificationSettingsIntentSpec(
  val action: String,
  /** `EXTRA_APP_PACKAGE` に入れるパッケージ名（アプリの通知の設定画面のとき）。 */
  val extraAppPackage: String?,
  /** Intent の data に入れる URI（アプリ情報の画面のとき）。 */
  val dataUri: String?,
)

/**
 * このアプリの通知の設定を開く Intent を選ぶ。Android 8 以降は通知の設定画面、
 * 7 には専用の画面が無いため「アプリ情報」の画面を開く。
 */
internal fun notificationSettingsIntentSpec(
  sdkInt: Int,
  packageName: String,
): NotificationSettingsIntentSpec =
  if (sdkInt >= Build.VERSION_CODES.O) {
    NotificationSettingsIntentSpec(Settings.ACTION_APP_NOTIFICATION_SETTINGS, packageName, null)
  } else {
    NotificationSettingsIntentSpec(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, null, "package:$packageName")
  }