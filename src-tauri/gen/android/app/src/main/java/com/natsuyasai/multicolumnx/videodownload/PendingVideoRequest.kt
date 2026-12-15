package com.natsuyasai.multicolumnx.videodownload

/**
 * 画面の操作（通知の許可・保存先の選択）の結果を待っている、動画ダウンロード要求 1 件分の状態。
 * 結果は requestId を付けて [reply] で Rust へ返す。UI スレッドからのみ操作する前提で、Android には依存しない。
 *
 * 画面（Activity）が破棄されると結果が届かなくなるため、[destroy] で待っている要求へ必ず aborted を返し、
 * Rust の待機を解放する。
 *
 * @param reply 結果を Rust へ返す（本番は AppBridge.onVideoDownloadReply）
 * @param isAlive 画面が破棄・終了に向かっていないか
 */
class PendingVideoRequest(
  private val reply: (requestId: Long, status: String, detail: String) -> Unit,
  private val isAlive: () -> Boolean,
) {
  private var requestId: Long? = null
  private var destroyed = false

  /**
   * 要求を開始し、[launch] で画面の操作を起動する。画面が破棄済み・終了中なら起動せず aborted を返す。
   * [launch] が例外を投げたときは [failureStatus] を返す。
   */
  fun begin(
    requestId: Long,
    failureStatus: String,
    launch: () -> Unit,
  ) {
    if (destroyed || !isAlive()) {
      reply(requestId, ABORTED, "")
      return
    }
    abortPending()
    this.requestId = requestId
    try {
      launch()
    } catch (e: Exception) {
      this.requestId = null
      reply(requestId, failureStatus, e.javaClass.simpleName)
    }
  }

  /** 待っている要求へ結果を返す。待っている要求が無ければ何もせず false を返す（画面の作り直し後に届いた結果など）。 */
  fun complete(
    status: String,
    detail: String,
  ): Boolean {
    val id = requestId ?: return false
    requestId = null
    reply(id, status, detail)
    return true
  }

  /** 画面の破棄。待っている要求へ aborted を返し、以後の開始は即 aborted にする。 */
  fun destroy() {
    destroyed = true
    abortPending()
  }

  private fun abortPending() {
    val id = requestId ?: return
    requestId = null
    reply(id, ABORTED, "")
  }

  companion object {
    const val ABORTED = "aborted"
  }
}