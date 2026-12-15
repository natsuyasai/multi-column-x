package com.natsuyasai.multicolumnx.videodownload

/**
 * 保存に失敗・中断したときに、作られた保存先の文書を削除する。
 * 保存先のアプリが削除に対応していないと false や例外になるが、呼び出し側（Rust）の処理は止めない。
 * 削除を試みた後は、成否に関わらず保存先の永続的な権限を解放する（権限の数にはアプリごとの上限があるため）。
 *
 * @param delete 文書を削除する（削除できたら true）
 * @param release 保存先の永続的な権限を解放する（例外は握りつぶさず [onFailure] へ知らせる）
 * @param onFailure 削除・解放できなかったことを知らせる（ログ用。保存先の URI は渡さない）
 */
class DestinationDeleter(
  private val delete: (uri: String) -> Boolean,
  private val release: (uri: String) -> Unit,
  private val onFailure: (error: Exception?) -> Unit,
) {
  fun delete(uri: String) {
    try {
      if (!delete.invoke(uri)) onFailure(null)
    } catch (e: Exception) {
      onFailure(e)
    } finally {
      try {
        release.invoke(uri)
      } catch (e: Exception) {
        onFailure(e)
      }
    }
  }
}