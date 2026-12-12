package com.natsuyasai.multicolumnx.media

import org.json.JSONException
import org.json.JSONObject

enum class MediaKind { PHOTO, VIDEO, GIF }

/** 画像は拡大表示を直接出し、動画と GIF は先に長押しメニューを出す。 */
enum class MediaLayerMode { PREVIEW, MENU }

/** 重ね表示の文言。アプリの表示言語で Rust が作る。 */
data class MediaLayerLabels(
  val enlarge: String,
  val download: String,
  val popup: String,
  val loading: String,
  val loadFailed: String,
  val playFailed: String,
  val close: String,
)

/** 拡大表示の重ね表示の内容。Rust（commands/media_layer.rs）が検証して作る。 */
data class MediaLayerSpec(
  val requestId: Long,
  val mode: MediaLayerMode,
  val kind: MediaKind,
  val thumbnailUrl: String,
  val sourceUrl: String?,
  val downloadPayload: String?,
  val popupUrl: String?,
  /** 動画を音ありで再生するか（設定「拡大表示の動画の音を出す」）。GIF は値にかかわらず無音 */
  val sound: Boolean,
  val labels: MediaLayerLabels,
)

/** Rust から届いた JSON を読む。欠落や許可外の値があれば null。 */
fun parseMediaLayerSpec(raw: String): MediaLayerSpec? =
  try {
    readMediaLayerSpec(JSONObject(raw))?.takeIf { it.isShowable() }
  } catch (e: JSONException) {
    null
  }

private fun readMediaLayerSpec(json: JSONObject): MediaLayerSpec? {
  val mode =
    when (json.getString("mode")) {
      "preview" -> MediaLayerMode.PREVIEW
      "menu" -> MediaLayerMode.MENU
      else -> return null
    }
  val kind =
    when (json.getString("kind")) {
      "photo" -> MediaKind.PHOTO
      "video" -> MediaKind.VIDEO
      "gif" -> MediaKind.GIF
      else -> return null
    }
  val labels = json.getJSONObject("labels")
  return MediaLayerSpec(
    requestId = json.getLong("requestId"),
    mode = mode,
    kind = kind,
    thumbnailUrl = json.getString("thumbnailUrl"),
    sourceUrl = json.nullableString("sourceUrl"),
    downloadPayload = json.nullableString("downloadPayload"),
    popupUrl = json.nullableString("popupUrl"),
    // 古い内容や欠落は音あり（従来どおり）。Rust は常に真偽値を渡す
    sound = json.optBoolean("sound", true),
    labels =
      MediaLayerLabels(
        enlarge = labels.getString("enlarge"),
        download = labels.getString("download"),
        popup = labels.getString("popup"),
        loading = labels.getString("loading"),
        loadFailed = labels.getString("loadFailed"),
        playFailed = labels.getString("playFailed"),
        close = labels.getString("close"),
      ),
  )
}

/** JSON の null と欠落は null。optString は null を文字列 "null" にするため使わない。 */
private fun JSONObject.nullableString(name: String): String? = if (isNull(name)) null else getString(name)

/** 読み込む URL と、表示の仕方と種類の組み合わせを確かめる。 */
private fun MediaLayerSpec.isShowable(): Boolean {
  if (!isAllowedMediaImageUrl(thumbnailUrl)) return false
  return when (kind) {
    MediaKind.PHOTO ->
      mode == MediaLayerMode.PREVIEW && sourceUrl != null && isAllowedMediaImageUrl(sourceUrl)
    MediaKind.VIDEO, MediaKind.GIF ->
      mode == MediaLayerMode.MENU && (sourceUrl == null || isAllowedMediaVideoUrl(sourceUrl))
  }
}

/** 拡大表示の動画を無音で再生するか。GIF は常に無音で、動画は「拡大表示の動画の音を出す」が OFF のとき無音にする。 */
fun MediaLayerSpec.playsSilently(): Boolean = kind == MediaKind.GIF || !sound