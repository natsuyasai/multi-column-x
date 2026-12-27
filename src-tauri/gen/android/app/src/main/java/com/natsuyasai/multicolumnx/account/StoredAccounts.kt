package com.natsuyasai.multicolumnx.account

import java.io.File

private const val ACCOUNT_PREFIX = "account-"

/** 端末にログイン状態（プロファイルか、保存済みの Cookie）が残っているアカウントの ID を集める。 */
fun storedAccountIds(
  profileNames: List<String>,
  filesDir: File,
): Set<String> {
  val snapshotDirs = File(filesDir, "accounts").list().orEmpty().toList()
  return (profileNames + snapshotDirs)
    .filter { it.startsWith(ACCOUNT_PREFIX) }
    .map { it.removePrefix(ACCOUNT_PREFIX) }
    .toSet()
}

/**
 * アプリの起動時に端末にあったアカウントの控え。Rust が、登録の無いものを片付けるために読む。
 * 起動後に追加しているアカウントを巻き込まないよう、プロセスで最初の画面を作るときに 1 回だけ控える。
 */
object StoredAccounts {
  @Volatile
  private var captured: Set<String>? = null

  val ids: Set<String>
    get() = captured.orEmpty()

  fun capture(
    profileNames: List<String>,
    filesDir: File,
  ) {
    if (captured == null) captured = storedAccountIds(profileNames, filesDir)
  }
}