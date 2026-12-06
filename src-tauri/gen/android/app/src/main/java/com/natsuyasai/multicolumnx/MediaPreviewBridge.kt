package com.natsuyasai.multicolumnx

import android.os.SystemClock

/**
 * カラム / ポップアップの WebView 内の JS（media_preview_touch）から addWebMessageListener 経由で
 * 届く [BridgeMessage.OpenMediaPreview] を、確認してからコールバックへ渡すハンドラ。
 * JS からは window.__mcxMediaPreviewBridge.postMessage(JSON文字列) で呼び出される。
 *
 * 送信元は JS の申告ではなく、ここで保持する [sourceId]（Rust の registry キーと同じラベル）を使う。
 * 指の記録（[MediaGestureGate]）が長押しを裏付けない要求と、間隔の短い要求は捨てる。
 * WebView ごとに 1 つ作る。時刻は [MediaGestureGate] と同じ uptimeMillis。
 */
class MediaPreviewBridge(
  private val sourceId: String,
  private val gate: MediaGestureGate,
  private val onRequest: (sourceId: String, payloadJson: String) -> Unit,
  private val clock: () -> Long = { SystemClock.uptimeMillis() },
) {
  private var lastAcceptedAt: Long? = null

  fun handle(message: BridgeMessage) {
    if (message !is BridgeMessage.OpenMediaPreview) return
    if (message.payloadJson.length > MAX_PAYLOAD_CHARS) return
    val now = clock()
    val last = lastAcceptedAt
    if (last != null && now - last < MIN_INTERVAL_MS) return
    if (!gate.accepts(sourceId, now)) return
    lastAcceptedAt = now
    onRequest(sourceId, message.payloadJson)
  }

  companion object {
    const val MAX_PAYLOAD_CHARS = 65_536
    const val MIN_INTERVAL_MS = 500L
  }
}