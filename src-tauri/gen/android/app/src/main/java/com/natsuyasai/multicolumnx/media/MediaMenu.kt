package com.natsuyasai.multicolumnx.media

private const val COLUMN_ID_PREFIX = "column-"

/** 動画と GIF の長押しメニューの項目（表示順）。 */
enum class MediaMenuItem { ENLARGE, DOWNLOAD, POPUP }

/**
 * 長押しメニューに出す項目。「ダウンロード」と「ポップアップで表示」は実行できる場合だけ出す。
 * multiColumn（複数カラム表示中か）はポップアップの項目だけに使い、拡大表示の条件にはしない。
 */
fun mediaMenuItems(
  spec: MediaLayerSpec,
  sourceId: String,
  multiColumn: Boolean,
): List<MediaMenuItem> =
  buildList {
    add(MediaMenuItem.ENLARGE)
    if (spec.downloadPayload != null) add(MediaMenuItem.DOWNLOAD)
    if (spec.popupUrl != null && sourceId.startsWith(COLUMN_ID_PREFIX) && multiColumn) {
      add(MediaMenuItem.POPUP)
    }
  }

/**
 * 長押しメニューを置く位置（左上）。指の位置に置き、はみ出す軸は反転する。反転しても収まらなければ
 * 内側へ寄せる。inject の computeLongPressMenuPosition と同じ規則。
 */
fun computeMediaMenuPosition(
  anchorX: Int,
  anchorY: Int,
  menuWidth: Int,
  menuHeight: Int,
  areaWidth: Int,
  areaHeight: Int,
): Pair<Int, Int> =
  placeMediaMenuAxis(anchorX, menuWidth, areaWidth) to
    placeMediaMenuAxis(anchorY, menuHeight, areaHeight)

private fun placeMediaMenuAxis(
  at: Int,
  size: Int,
  limit: Int,
): Int {
  val placed =
    when {
      at + size <= limit -> at
      at - size >= 0 -> at - size
      else -> limit - size
    }
  // 指の位置が領域の外でも、領域の中に収める
  return placed.coerceAtMost(limit - size).coerceAtLeast(0)
}