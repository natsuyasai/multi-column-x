package com.natsuyasai.multicolumnx.media

enum class LoadState { PENDING, LOADED, FAILED }

/** 拡大表示に重ねる失敗の種類。 */
enum class MediaFailure { LOAD_FAILED, PLAY_FAILED }

/**
 * 拡大表示の読み込みの状態。サムネイルを先に出し、高解像度の画像か動画が表示できたら差し替える。
 * source は画像では高解像度の画像、動画と GIF では再生用データ。PC の拡大ページと同じ規則。
 */
data class MediaPreviewLoad(
  val kind: MediaKind,
  val thumbnail: LoadState,
  val source: LoadState,
) {
  fun thumbnailResult(ok: Boolean): MediaPreviewLoad {
    if (thumbnail != LoadState.PENDING) return this
    return copy(thumbnail = resultState(ok))
  }

  /** 表示できた後の失敗（再生中のエラー）は失敗にする。失敗した後と、表示できた後の成功は変えない。 */
  fun sourceResult(ok: Boolean): MediaPreviewLoad {
    val changes = source == LoadState.PENDING || (source == LoadState.LOADED && !ok)
    return if (changes) copy(source = resultState(ok)) else this
  }

  /** 何も表示できないため閉じる。 */
  val shouldClose: Boolean get() = thumbnail == LoadState.FAILED && source == LoadState.FAILED
  val showsSource: Boolean get() = source == LoadState.LOADED
  val showsThumbnail: Boolean get() = thumbnail == LoadState.LOADED && source != LoadState.LOADED
  val showsSpinner: Boolean get() = source == LoadState.PENDING

  val failure: MediaFailure?
    get() =
      when {
        source != LoadState.FAILED -> null
        kind == MediaKind.PHOTO -> MediaFailure.LOAD_FAILED
        else -> MediaFailure.PLAY_FAILED
      }

  private fun resultState(ok: Boolean): LoadState = if (ok) LoadState.LOADED else LoadState.FAILED

  companion object {
    /** 読み込みの開始時の状態。再生用データが無ければ、最初から再生できないとする。 */
    fun start(
      kind: MediaKind,
      hasSource: Boolean,
    ): MediaPreviewLoad =
      MediaPreviewLoad(
        kind,
        thumbnail = LoadState.PENDING,
        source = if (hasSource) LoadState.PENDING else LoadState.FAILED,
      )
  }
}