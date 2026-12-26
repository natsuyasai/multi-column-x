package com.natsuyasai.multicolumnx.account

import android.util.Log
import android.webkit.WebView
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File

/** アカウント ID から WebView Profile / Cookie 保存ディレクトリ共通のプロファイル名を生成する。 */
fun getCookieProfileName(accountId: String): String = "account-$accountId"

/**
 * loadUrl の前にグローバル CookieManager へのアカウント Cookie 設定（フォールバック）が
 * 必要かどうかを判定する。プロファイル適用済み、またはアカウント指定なしの場合は不要。
 */
fun needsCookieFallback(
  profileApplied: Boolean,
  accountId: String,
): Boolean = !profileApplied && accountId.isNotEmpty()

/** "k=v; k2=v2" 形式の Cookie 文字列を空白・空要素を除いた個別 Cookie のリストに分解する。 */
fun parseCookieString(cookieString: String): List<String> =
  cookieString
    .split(";")
    .map { it.trim() }
    .filter { it.isNotEmpty() }

/** WebView Profile API（アカウントごとのセッション分離）のサポート判定と適用。 */
object WebViewProfiles {
  private const val TAG = "WebViewProfiles"

  // androidx.webkit に存在しない feature 文字列を渡すと isFeatureSupported が
  // RuntimeException を投げて常に false 判定になるため、必ず定数を参照する。
  internal val FEATURE = WebViewFeature.MULTI_PROFILE

  val isSupported: Boolean
    get() =
      try {
        WebViewFeature.isFeatureSupported(FEATURE)
      } catch (e: Exception) {
        false
      }

  /**
   * account-{accountId} プロファイルを作成して webView に適用する。
   *
   * setProfile は「WebView を使用する前」に呼ぶ必要があるため、呼び出し側は WebView 生成直後
   * （settings 変更や Cookie 操作の前）にこのメソッドを呼ぶこと。
   * サードパーティ Cookie 許可（api.x.com の 401 対策）はデフォルトの CookieManager ではなく
   * プロファイル自身の CookieManager に対して設定する。
   *
   * プロファイル初回作成時は空セッションのため、filesDir 配下に AddAccount ログイン時の
   * Cookie スナップショット（x_cookies.txt）があればプロファイルへ移行する。
   *
   * @return 適用に成功したら true。失敗時は警告ログを残して false を返す。
   */
  fun apply(
    webView: WebView,
    accountId: String,
    contextName: String,
    filesDir: File? = null,
  ): Boolean =
    try {
      val profileName = getCookieProfileName(accountId)
      val store = ProfileStore.getInstance()
      // getOrCreateProfile より前に存在判定し、初回作成時のみ Cookie を移行する（冪等）。
      val isNewProfile = !store.allProfileNames.contains(profileName)
      val profile = store.getOrCreateProfile(profileName)
      WebViewCompat.setProfile(webView, profileName)
      profile.cookieManager.setAcceptThirdPartyCookies(webView, true)
      if (isNewProfile && filesDir != null) {
        migrateLegacyCookies(profile, accountId, filesDir)
      }
      true
    } catch (e: Exception) {
      Log.w(TAG, "Profile API unavailable for $contextName: ${e.message}")
      false
    }

  /**
   * 指定したプロファイル名でプロファイルを作成し webView に適用する（Cookie 移行は行わない）。
   * 再認証の一時プロファイルなど、新規ログイン用の空セッションが欲しい場合に使う。
   *
   * setProfile は「WebView を使用する前」に呼ぶ必要がある点は [apply] と同様。
   *
   * @return 成功した場合は適用済みの [Profile]。失敗時は警告ログを残して null。
   */
  fun applyNamed(
    webView: WebView,
    profileName: String,
    contextName: String,
  ): Profile? =
    try {
      val store = ProfileStore.getInstance()
      val profile = store.getOrCreateProfile(profileName)
      WebViewCompat.setProfile(webView, profileName)
      profile.cookieManager.setAcceptThirdPartyCookies(webView, true)
      profile
    } catch (e: Exception) {
      Log.w(TAG, "Profile API unavailable for $contextName: ${e.message}")
      null
    }

  /**
   * 名前を指定してプロファイルを取得する（存在しなければ作成）。
   * 再認証の commit 先（対象アカウントのライブプロファイル）取得に使う。
   *
   * @return 取得できた [Profile]。失敗時は警告ログを残して null。
   */
  fun getProfileByName(profileName: String): Profile? =
    try {
      ProfileStore.getInstance().getOrCreateProfile(profileName)
    } catch (e: Exception) {
      Log.w(TAG, "getProfileByName: failed for $profileName: ${e.message}")
      null
    }

  /**
   * 残っている再認証の一時プロファイルを削除する。読み込み済みのプロファイルは削除できないため、
   * 起動時、カラムなどの WebView を作る前に UI スレッドで呼ぶこと。
   */
  fun deleteReauthTemps() =
    withStore("deleteReauthTemps") { store ->
      deleteReauthTempProfiles(store.allProfileNames) {
        store.deleteProfile(it)
      }
    }

  /**
   * [pending] に記録したプロファイルを削除する。[registered] は、いま設定に登録されているプロファイル名。
   * 登録の無いプロファイルは読み込まれないため、カラムを作った後でもよい。UI スレッドで呼ぶこと。
   */
  fun deleteLeftovers(
    pending: PendingProfileDeletions,
    registered: Set<String>,
  ) = withStore("deleteLeftovers") { store ->
    runPendingDeletions(store.allProfileNames, pending, registered) { store.deleteProfile(it) }
  }

  private fun withStore(
    label: String,
    action: (ProfileStore) -> Unit,
  ) {
    if (!isSupported) return
    try {
      action(ProfileStore.getInstance())
    } catch (e: Exception) {
      Log.w(TAG, "$label: failed: ${e.message}")
    }
  }

  /** 端末にあるプロファイル名の一覧（読み込みはしない）。UI スレッドで呼ぶこと。非対応・失敗なら空。 */
  fun allNames(): List<String> {
    if (!isSupported) return emptyList()
    return try {
      ProfileStore.getInstance().allProfileNames
    } catch (e: Exception) {
      Log.w(TAG, "allNames: failed: ${e.message}")
      emptyList()
    }
  }

  /**
   * [pending] に記録済みのプロファイルを消す。このプロセスで読み込み済みなら削除できないため、
   * ログイン状態だけを消し、記録を残して次の起動での削除に任せる。UI スレッドで呼ぶこと。
   */
  fun deleteOrClearSession(
    profileName: String,
    pending: PendingProfileDeletions,
  ) {
    try {
      val store = ProfileStore.getInstance()
      try {
        store.deleteProfile(profileName)
        pending.remove(profileName)
      } catch (e: IllegalStateException) {
        Log.i(TAG, "deleteOrClearSession: $profileName is in use, deleting on the next launch")
        store.getProfile(profileName)?.let { clearSession(it) }
      }
    } catch (e: Exception) {
      Log.w(TAG, "deleteOrClearSession: failed for $profileName: ${e.message}")
    }
  }

  /**
   * [profile] のログイン状態（Cookie とサイトのデータ）を消す。プロファイル自体は使用中に削除できないため、
   * 次回起動時の削除を待たずにセッションだけを無効にする。UI スレッドで呼ぶこと。
   */
  fun clearSession(profile: Profile) {
    try {
      val cookieManager = profile.cookieManager
      cookieManager.removeAllCookies { cookieManager.flush() }
      profile.webStorage.deleteAllData()
    } catch (e: Exception) {
      Log.w(TAG, "clearSession: failed: ${e.message}")
    }
  }

  // AddAccount ログイン時に保存した Cookie スナップショットを新規プロファイルの
  // CookieManager へ流し込む。auth_token は長寿命のため概ねセッションを引き継げる。
  // 移行に失敗してもログイン画面から再ログインすれば回復するため、例外は警告に留める。
  private fun migrateLegacyCookies(
    profile: Profile,
    accountId: String,
    filesDir: File,
  ) {
    try {
      val cookieFile = File(filesDir, "accounts/${getCookieProfileName(accountId)}/x_cookies.txt")
      if (!cookieFile.exists()) return
      val cookies = parseCookieString(cookieFile.readText())
      if (cookies.isEmpty()) return

      val cookieManager = profile.cookieManager
      writeXCookies(cookieManager, cookies)
      cookieManager.flush()
      Log.i(TAG, "migrateLegacyCookies: migrated ${cookies.size} cookies for $accountId")
    } catch (e: Exception) {
      Log.w(TAG, "migrateLegacyCookies: failed for $accountId: ${e.message}")
    }
  }
}