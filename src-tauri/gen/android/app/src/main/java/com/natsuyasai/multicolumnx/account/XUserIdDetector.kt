package com.natsuyasai.multicolumnx.account

import com.natsuyasai.multicolumnx.util.UiThread

/** アカウントのプロファイルの CookieManager から twid Cookie を読み、X ユーザー ID を取り出す。 */
class XUserIdDetector(
  private val uiThread: UiThread,
) {
  // X ユーザー ID を返す（バックアップ復元の自動候補に使う後追い補完）。取得できない場合は空文字列。
  // プロファイル API 非対応端末の CookieManager は全アカウント共有でアカウントを特定できないため、取得しない。
  // JNI スレッドから呼ばれる。ProfileStore の操作は UI スレッドで行う必要があるため runOnUiThreadSync で同期する。
  fun detectXUserId(accountId: String): String {
    if (!WebViewProfiles.isSupported) return ""
    var detected = ""
    uiThread.runOnUiThreadSync {
      val cookieManager =
        WebViewProfiles.getProfileByName(getCookieProfileName(accountId))?.cookieManager
      if (cookieManager != null) {
        detected = twidUserIdFromCookieString(cookieManager.getCookie("https://x.com") ?: "") ?: ""
      }
    }
    return detected
  }
}