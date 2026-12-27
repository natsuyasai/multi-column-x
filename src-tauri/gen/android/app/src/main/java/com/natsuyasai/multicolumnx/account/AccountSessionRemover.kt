package com.natsuyasai.multicolumnx.account

import java.io.File

private val SAFE_ACCOUNT_ID = Regex("^[A-Za-z0-9_-]+$")

/**
 * 削除したアカウント（追加を取り消したものを含む）のログイン状態を端末から片付ける。
 *
 * @param filesDir アプリの filesDir。Activity の初期化後でないと取れないため、呼び出し時に取得する
 * @param profilesSupported Profile API に対応しているか
 * @param deleteOrClear プロファイル名を受け取り、プロファイルを消す。使用中ならログイン状態だけを消す
 */
class AccountSessionRemover(
  private val filesDir: () -> File,
  private val profilesSupported: () -> Boolean,
  private val deleteOrClear: (String) -> Unit,
) {
  /**
   * プロファイルの削除を次回起動時に予約し、保存済みの Cookie（x_cookies.txt）と、いまのログイン状態を消す。
   * 予約できなければ例外を投げる。JNI スレッドから呼ばれる。
   * 非対応端末の共有 CookieManager は消さない（次にアカウントを切り替えたときに入れ替わる）。
   */
  fun remove(accountId: String) {
    // アカウント ID をパスに使うため、区切り文字などを含むものは受け付けない
    require(SAFE_ACCOUNT_ID.matches(accountId)) { "unsafe account id" }
    val profileName = getCookieProfileName(accountId)
    val root = filesDir()
    val supported = profilesSupported()
    if (supported) PendingProfileDeletions(root).add(profileName)
    // Rust が消すデータフォルダとは別の場所（filesDir の下）にある
    val snapshotDir = File(root, "accounts/$profileName")
    check(!snapshotDir.exists() || snapshotDir.deleteRecursively()) { "failed to delete the cookie snapshot" }
    if (supported) deleteOrClear(profileName)
  }

  /** [accountIds] のすべてに [remove] を行う。途中の失敗では止めず、最後に最初の例外を投げる。 */
  fun removeAll(accountIds: List<String>) {
    val failures =
      accountIds.mapNotNull { id ->
        try {
          remove(id)
          null
        } catch (e: Exception) {
          e
        }
      }
    failures.firstOrNull()?.let { throw it }
  }
}