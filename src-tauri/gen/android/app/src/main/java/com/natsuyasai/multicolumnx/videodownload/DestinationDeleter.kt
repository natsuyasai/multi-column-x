package com.natsuyasai.multicolumnx.videodownload

import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

/**
 * 保存に失敗・中断したときに、作られた保存先の文書を削除する。
 * 既存のファイルを上書き先に選んだ場合にそれを消さないよう、対象は、空の文書と、空の状態から書き始めた文書だけにする。
 * 保存先のアプリが削除に対応していないと false や例外になるが、呼び出し側（Rust）の処理は止めない。
 * 削除を試みた後は、成否に関わらず保存先の永続的な権限を解放する（権限の数にはアプリごとの上限があるため）。
 * 削除に成功すると OS が権限も取り消すため、その後の解放が例外になるのは想定内で、知らせない。
 *
 * @param isEmpty 文書が空か。大きさが分からなければ false（例外も false として扱う）
 * @param delete 文書を削除する（削除できたら true）
 * @param release 保存先の永続的な権限を解放する（例外は外へ出さない）
 * @param onFailure 削除できなかったことを 1 回だけ知らせる（ログ用。保存先の URI は渡さない）
 */
class DestinationDeleter(
  private val isEmpty: (uri: String) -> Boolean,
  private val delete: (uri: String) -> Boolean,
  private val release: (uri: String) -> Unit,
  private val onFailure: (error: Exception?) -> Unit,
) {
  // 空の状態から書き始めた保存先（書きかけで中身があっても、消してよい）
  private val startedEmpty = Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

  /** [uri] へ書き込む前に呼ぶ。 */
  fun beforeWrite(uri: String) {
    if (checkEmpty(uri)) startedEmpty.add(uri)
  }

  /** [uri] へ書き終えたら呼ぶ（書きかけとして扱うのをやめる）。 */
  fun afterWrite(uri: String) {
    startedEmpty.remove(uri)
  }

  fun delete(uri: String) {
    val deletable = startedEmpty.remove(uri) || checkEmpty(uri)
    try {
      if (deletable && !delete.invoke(uri)) onFailure(null)
    } catch (e: Exception) {
      onFailure(e)
    } finally {
      try {
        release.invoke(uri)
      } catch (e: Exception) {
        // 削除済みの文書の権限は OS が取り消すため、解放の失敗は想定内。
      }
    }
  }

  private fun checkEmpty(uri: String): Boolean =
    try {
      isEmpty(uri)
    } catch (e: Exception) {
      false
    }
}