package com.natsuyasai.multicolumnx.media

import android.content.Context
import android.content.res.Configuration
import android.widget.FrameLayout
import com.natsuyasai.multicolumnx.AppBridge

/** 画像を読み込む大きさ（長辺）の上限。画面の長辺の 2 倍までで、これは超えない。 */
private const val MAX_IMAGE_DIMENSION = 4096

/**
 * 拡大表示と長押しメニューの重ね表示（[MediaLayerController] の画面側）。UI スレッド専用。
 * View は表示のたびに作り、画面全体（content）の最前面へ重ねる。
 */
class MediaLayer(
  private val context: Context,
  private val contentRoot: () -> FrameLayout,
  private val evaluateInSource: (sourceId: String, script: String) -> Unit,
  private val restoreOverlayOrder: () -> Unit,
) : MediaLayerPort {
  val controller = MediaLayerController(this)
  private var view: MediaLayerView? = null
  private val imageLoaderHolder = lazy { MediaImageLoader(maxImageDimension()) }
  private val imageLoader by imageLoaderHolder

  /** 重ね表示を出す。受け付けられたら true。 */
  fun show(
    sourceId: String,
    spec: MediaLayerSpec,
    multiColumn: Boolean,
    anchor: Pair<Float, Float>?,
  ): Boolean = controller.show(sourceId, spec, multiColumn, anchor, ScreenShape.of(context.resources.configuration))

  fun configurationChanged(configuration: Configuration) {
    controller.configurationChanged(ScreenShape.of(configuration))
  }

  /** Activity が破棄される。重ね表示を外し、画像の読み込みのスレッドを止める。 */
  fun destroy() {
    dismiss()
    if (imageLoaderHolder.isInitialized()) imageLoader.shutdown()
  }

  fun bringToFront() {
    view?.bringToFront()
  }

  override fun showMenu(
    items: List<MediaMenuItem>,
    labels: MediaLayerLabels,
    anchor: Pair<Float, Float>?,
  ) {
    lateinit var menu: MediaMenuLayerView
    menu = MediaMenuLayerView(context, items, labels, anchor, controller::select) { closeFrom(menu) }
    attach(menu)
  }

  override fun showPreview(
    spec: MediaLayerSpec,
    token: Int,
  ) {
    val videoUrl = spec.sourceUrl.takeIf { spec.kind != MediaKind.PHOTO }
    lateinit var preview: MediaPreviewLayerView
    preview = MediaPreviewLayerView(context, spec.labels, videoUrl != null) { closeFrom(preview) }
    attach(preview)
    imageLoader.load(spec.thumbnailUrl) { bitmap ->
      preview.setThumbnail(bitmap)
      controller.thumbnailResult(token, bitmap != null)
    }
    if (videoUrl != null) {
      preview.play(
        videoUrl,
        silent = spec.kind == MediaKind.GIF,
        onRendering = { controller.sourceResult(token, true) },
        onError = { controller.sourceResult(token, false) },
      )
    } else if (spec.kind == MediaKind.PHOTO) {
      spec.sourceUrl?.let { url ->
        imageLoader.load(url) { bitmap ->
          preview.setSource(bitmap)
          controller.sourceResult(token, bitmap != null)
        }
      }
    }
  }

  override fun render(
    load: MediaPreviewLoad,
    labels: MediaLayerLabels,
  ) {
    (view as? MediaPreviewLayerView)?.render(load, labels)
  }

  override fun dismiss() {
    val current = view ?: return
    view = null
    imageLoader.cancel()
    current.release()
    contentRoot().removeView(current)
  }

  override fun download(payloadJson: String) {
    // 送り先の URL は Rust が再検証する
    AppBridge.onVideoDownloadRequest(payloadJson)
  }

  override fun openPopup(
    sourceId: String,
    url: String,
  ) {
    // 表示ページの URL と登録済みのカラムかは Rust が再検証する
    AppBridge.onMediaPopupRequest(sourceId, url)
  }

  override fun evaluate(
    sourceId: String,
    script: String,
  ) {
    evaluateInSource(sourceId, script)
  }

  private fun attach(next: MediaLayerView) {
    view = next
    contentRoot().addView(
      next,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
    )
    restoreOverlayOrder()
  }

  /** 外した View に届く取り消しで、次の重ね表示を閉じないようにする。 */
  private fun closeFrom(origin: MediaLayerView) {
    if (view === origin) controller.close()
  }

  private fun maxImageDimension(): Int {
    val metrics = context.resources.displayMetrics
    return minOf(maxOf(metrics.widthPixels, metrics.heightPixels) * 2, MAX_IMAGE_DIMENSION)
  }
}