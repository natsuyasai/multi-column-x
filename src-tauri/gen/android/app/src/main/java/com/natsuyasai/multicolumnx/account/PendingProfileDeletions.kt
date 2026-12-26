package com.natsuyasai.multicolumnx.account

import android.util.Log
import java.io.File
import java.io.IOException

private const val TAG = "PendingProfileDeletions"

/**
 * 次回の起動時に削除する WebView プロファイル名の記録（1 行に 1 つ）。
 *
 * プロファイルは、このプロセスで一度でも読み込むと削除できない（ProfileStore.deleteProfile が例外を投げる）。
 * そのため使い終えた時点では記録だけを残し、次の起動で、設定に登録が無いことを確かめてから [runPendingDeletions] で削除する。
 */
class PendingProfileDeletions(
  private val directory: File,
) {
  private val file = File(directory, FILE_NAME)

  /** [name] を記録する。書き込めなければ例外を投げる（呼び出し元が失敗として扱い、やり直せるようにする）。 */
  fun add(name: String) = update { it + name }

  /** [name] を記録から外す。 */
  fun remove(name: String) = update { it - name }

  fun names(): Set<String> =
    synchronized(LOCK) {
      if (!file.exists()) return emptySet()
      file.readLines().filter { it.isNotEmpty() }.toSet()
    }

  private fun update(change: (Set<String>) -> Set<String>) {
    synchronized(LOCK) {
      val current = names()
      val next = change(current)
      if (next == current) return
      // 書きかけで終わっても元の記録を失わないよう、別のファイルに書いてから置き換える
      val temp = File(directory, "$FILE_NAME.tmp")
      temp.writeText(next.joinToString("") { "$it\n" })
      if (temp.renameTo(file)) return
      // Android では既存のファイルを置き換えるが、置き換えない環境（Windows の単体テスト）では消してから移す
      file.delete()
      if (!temp.renameTo(file)) throw IOException("failed to replace $FILE_NAME")
    }
  }

  private companion object {
    private const val FILE_NAME = "pending_profile_deletions.txt"

    // JNI のスレッドと UI スレッドから、別々のインスタンスで同じファイルを扱う
    private val LOCK = Any()
  }
}

/**
 * [pending] に記録したプロファイルを削除する。
 * [registered]（いま設定に登録されているプロファイル名）にあるものは、削除の保存に失敗したなどで登録に戻ったもの
 * なので、消さずに記録だけを外す。削除できなかったもの（使用中など）は記録に残し、次回の起動でやり直す。
 *
 * @param existing 端末にあるプロファイル名の一覧
 * @param delete プロファイルを削除する。使用中なら例外を投げる
 */
fun runPendingDeletions(
  existing: List<String>,
  pending: PendingProfileDeletions,
  registered: Set<String>,
  delete: (String) -> Boolean,
) {
  for (name in pending.names()) {
    try {
      if (name !in registered && name in existing) delete(name)
      pending.remove(name)
    } catch (e: Exception) {
      Log.w(TAG, "runPendingDeletions: failed for $name: ${e.message}")
    }
  }
}

/** 再認証の一時プロファイルを削除する。どのプロファイルも読み込む前に呼ぶこと。使用中のものは次回の起動でやり直す。 */
fun deleteReauthTempProfiles(
  existing: List<String>,
  delete: (String) -> Boolean,
) {
  for (name in existing.filter { isReauthTempProfile(it) }) {
    try {
      delete(name)
    } catch (e: Exception) {
      Log.w(TAG, "deleteReauthTempProfiles: failed for $name: ${e.message}")
    }
  }
}