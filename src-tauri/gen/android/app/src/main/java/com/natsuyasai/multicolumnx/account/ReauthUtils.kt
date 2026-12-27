package com.natsuyasai.multicolumnx.account

private const val REAUTH_TEMP_PROFILE_PREFIX = "reauth-tmp-"

/** 再認証で使う一時 WebView プロファイル名。対象アカウントのライブプロファイルと衝突しない prefix を付ける。 */
fun reauthTempProfileId(uuid: String): String = REAUTH_TEMP_PROFILE_PREFIX + uuid

/** 再認証の一時プロファイルの名前か。 */
fun isReauthTempProfile(name: String): Boolean = name.startsWith(REAUTH_TEMP_PROFILE_PREFIX)

/**
 * 再認証で得た xUserId と登録済み expectedUserId から、書くべきセンチネル名を決める。
 * - xUserId が null → "reauth_mismatch"（識別子取得失敗＝検証不能）
 * - expectedUserId が非 null/非空 かつ xUserId と不一致 → "reauth_mismatch"
 * - それ以外（一致 or expectedUserId 未指定＝初回）→ "reauth_complete"
 */
fun reauthSentinelName(
  xUserId: String?,
  expectedUserId: String?,
): String =
  when {
    xUserId == null -> "reauth_mismatch"
    !expectedUserId.isNullOrEmpty() && expectedUserId != xUserId -> "reauth_mismatch"
    else -> "reauth_complete"
  }

/**
 * ログイン画面が破棄されるとき、代わりに書くべき取り消しのセンチネル名を返す。不要なら null。
 *
 * ランチャーから戻ると、singleTask の MainActivity の上にあるログイン画面は終了させられる。
 * 結果を書かないと、Rust が時間切れまで待ち続けて追加や再認証をやり直せない。
 * 終了ではない破棄（構成の変更や、OS が一時的に破棄したとき。[isFinishing] が false）では、
 * 画面が作り直されてログインを続けるため書かない。
 */
fun abandonedLoginSentinel(
  mode: String,
  finished: Boolean,
  isFinishing: Boolean,
): String? =
  when {
    finished || !isFinishing -> null
    mode == "reauth" -> "reauth_cancelled"
    else -> "add_account_login_cancelled"
  }

// Rust が結果を待つ時間（account.rs の SENTINEL_MAX_POLLS、10 分）より少し短くする。
private const val LOGIN_TIMEOUT_MS = 10 * 60 * 1000L - 5000L

/**
 * ログイン画面を時間切れにするか。Rust が待つのをやめた後にログインしても何も起きないため、その前に閉じる。
 * [startedAt] は画面の起動を要求した時刻（SystemClock.elapsedRealtime）。不明なら 0。
 */
fun isLoginExpired(
  startedAt: Long,
  now: Long,
): Boolean = startedAt > 0 && now - startedAt >= LOGIN_TIMEOUT_MS