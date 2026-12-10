package com.natsuyasai.multicolumnx.bridge

import android.os.SystemClock
import com.natsuyasai.multicolumnx.media.MediaGestureGate
import org.json.JSONException
import org.json.JSONObject

/**
 * カラム / ポップアップの WebView 内の JS（media_preview_touch）から addWebMessageListener 経由で
 * 届く [BridgeMessage.OpenMediaPreview] を、確認してからコールバックへ渡すハンドラ。
 * JS からは window.__mcxMediaPreviewBridge.postMessage(JSON文字列) で呼び出される。
 *
 * 送信元は JS の申告ではなく、ここで保持する [sourceId]（Rust の registry キーと同じラベル）を使う。
 * 指の記録（[MediaGestureGate]）が長押しを裏付けない要求と、間隔の短い要求は捨てる。受け付けた要求は
 * 要求の番号と一緒に指の記録へ残し、表示する時点でも同じ押下の要求かを確かめる。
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
    val requestId = readRequestId(message.payloadJson) ?: return
    if (!gate.accept(sourceId, now, requestId)) return
    lastAcceptedAt = now
    onRequest(sourceId, message.payloadJson)
  }

  /** 要求の番号。読めない要求は捨てる。 */
  private fun readRequestId(payloadJson: String): Long? =
    try {
      JSONObject(payloadJson).getLong("requestId")
    } catch (e: JSONException) {
      null
    } catch (e: StackOverflowError) {
      // 深く入れ子にした JSON
      null
    }

  companion object {
    const val MAX_PAYLOAD_CHARS = 65_536
    const val MIN_INTERVAL_MS = 500L
  }
}

private const val TYPE_OPEN_MEDIA_PREVIEW = "openMediaPreview"

/** 受け取る 1 通の最大の長さ。payload（上限 [MediaPreviewBridge.MAX_PAYLOAD_CHARS]）を文字列として包む分の余裕を持つ。 */
const val MAX_MEDIA_PREVIEW_MESSAGE_CHARS = MediaPreviewBridge.MAX_PAYLOAD_CHARS * 2 + 1024

/**
 * 拡大表示のブリッジに届いた 1 通を読む。長さは解析より前に確かめ、文字列でないメッセージ、
 * 解析できない JSON、payload が文字列でないものは null にする（例外は外へ出さない）。
 * read はメッセージの本文を返す（文字列以外のメッセージでは例外を投げうる）。
 */
fun readMediaPreviewMessage(read: () -> String?): BridgeMessage.OpenMediaPreview? =
  try {
    val data = read()
    if (data == null || data.length > MAX_MEDIA_PREVIEW_MESSAGE_CHARS) {
      null
    } else {
      val json = JSONObject(data)
      val payload = json.opt("payload") as? String
      if (json.opt("type") == TYPE_OPEN_MEDIA_PREVIEW && !payload.isNullOrEmpty()) {
        BridgeMessage.OpenMediaPreview(payload)
      } else {
        null
      }
    }
  } catch (e: JSONException) {
    null
  } catch (e: IllegalStateException) {
    // 文字列でないメッセージ
    null
  } catch (e: StackOverflowError) {
    // 深く入れ子にした JSON
    null
  }