package com.natsuyasai.multicolumnx.media

import org.json.JSONObject

/** 重ね表示のテストで使う内容。 */
const val TEST_IMAGE_URL = "https://pbs.twimg.com/media/a?format=jpg&name=small"
const val TEST_VIDEO_URL = "https://video.twimg.com/amplify_video/1/a.mp4"
const val TEST_PAGE_URL = "https://x.com/user/status/1/video/1"

val TEST_LABELS =
  MediaLayerLabels(
    enlarge = "拡大表示",
    download = "動画をダウンロード",
    popup = "動画をポップアップで表示",
    loading = "読み込み中",
    loadFailed = "読み込めませんでした",
    playFailed = "再生できません",
    close = "閉じる",
  )

/** Rust が作る内容と同じ形の、動画のメニューの JSON。 */
fun mediaLayerSpecJson(sound: Boolean = true): String =
  JSONObject()
    .put("requestId", 7)
    .put("mode", "menu")
    .put("kind", "video")
    .put("thumbnailUrl", TEST_IMAGE_URL)
    .put("sourceUrl", TEST_VIDEO_URL)
    .put("downloadPayload", "download")
    .put("popupUrl", TEST_PAGE_URL)
    .put("sound", sound)
    .put(
      "labels",
      JSONObject()
        .put("enlarge", TEST_LABELS.enlarge)
        .put("download", TEST_LABELS.download)
        .put("popup", TEST_LABELS.popup)
        .put("loading", TEST_LABELS.loading)
        .put("loadFailed", TEST_LABELS.loadFailed)
        .put("playFailed", TEST_LABELS.playFailed)
        .put("close", TEST_LABELS.close),
    ).toString()

fun testVideoSpec(
  kind: MediaKind = MediaKind.VIDEO,
  sourceUrl: String? = TEST_VIDEO_URL,
  downloadPayload: String? = "download",
  popupUrl: String? = TEST_PAGE_URL,
  sound: Boolean = true,
): MediaLayerSpec =
  MediaLayerSpec(
    requestId = 7,
    mode = MediaLayerMode.MENU,
    kind = kind,
    thumbnailUrl = TEST_IMAGE_URL,
    sourceUrl = sourceUrl,
    downloadPayload = downloadPayload,
    popupUrl = popupUrl,
    sound = sound,
    labels = TEST_LABELS,
  )

fun testPhotoSpec(): MediaLayerSpec =
  MediaLayerSpec(
    requestId = 7,
    mode = MediaLayerMode.PREVIEW,
    kind = MediaKind.PHOTO,
    thumbnailUrl = TEST_IMAGE_URL,
    sourceUrl = TEST_IMAGE_URL,
    downloadPayload = null,
    popupUrl = null,
    sound = true,
    labels = TEST_LABELS,
  )