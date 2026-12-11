package com.natsuyasai.multicolumnx.media

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.VideoView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

private const val MENU_BACKGROUND = 0xFF15202B.toInt()
private const val MENU_BORDER = 0xFF38444D.toInt()
private const val MENU_TEXT = 0xFFE7E9EA.toInt()
private const val FAILURE_BACKGROUND = 0x99000000.toInt()
private const val TEXT_SIZE_SP = 14f
private const val MENU_RADIUS_DP = 6
private const val MENU_ITEM_MIN_HEIGHT_DP = 48
private const val HORIZONTAL_PADDING_DP = 16
private const val FAILURE_MARGIN_DP = 32
private const val TAP_SLOP_DP = 10

/** 動画の描画開始の通知が来ない端末で、再生できているかを確かめるまでの時間（ms）。 */
private const val RENDERING_CHECK_DELAY_MS = 1000L

/**
 * 画面全体に重ねるネイティブの View。WebView は使わず、JavaScript のブリッジも付けない。
 * 触れた操作はすべてここで受け、下の画面へは渡さない。
 */
abstract class MediaLayerView(
  context: Context,
) : FrameLayout(context) {
  protected val density: Float = resources.displayMetrics.density

  protected fun dp(value: Int): Int = (value * density).toInt()

  protected val tapSlopPx: Float get() = TAP_SLOP_DP * density

  /** 読み込みと再生を止め、画像の参照を捨てる。View を外す前に呼ぶ。 */
  open fun release() {}
}

/** 長押しメニュー。項目の外に触れたら閉じる。 */
@SuppressLint("ViewConstructor")
class MediaMenuLayerView(
  context: Context,
  items: List<MediaMenuItem>,
  labels: MediaLayerLabels,
  /** 指を置いた画面座標。無ければ中央に置く */
  private val anchor: Pair<Float, Float>?,
  onSelect: (MediaMenuItem) -> Unit,
  private val onClose: () -> Unit,
) : MediaLayerView(context) {
  private val outsideTouch = MenuDismissDetector(tapSlopPx)

  private val menu =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      // 項目の間の余白に触れても、メニューの外の操作にしない
      isClickable = true
      background =
        GradientDrawable().apply {
          setColor(MENU_BACKGROUND)
          setStroke(maxOf(1, dp(1)), MENU_BORDER)
          cornerRadius = MENU_RADIUS_DP * density
        }
    }

  init {
    items.forEach { item ->
      menu.addView(
        menuItem(item.label(labels)) { onSelect(item) },
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
      )
    }
    addView(menu, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
  }

  private fun MediaMenuItem.label(labels: MediaLayerLabels): String =
    when (this) {
      MediaMenuItem.ENLARGE -> labels.enlarge
      MediaMenuItem.DOWNLOAD -> labels.download
      MediaMenuItem.POPUP -> labels.popup
    }

  private fun menuItem(
    label: String,
    onClick: () -> Unit,
  ): TextView =
    TextView(context).apply {
      text = label
      setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_SIZE_SP)
      setTextColor(MENU_TEXT)
      gravity = Gravity.CENTER_VERTICAL
      minHeight = dp(MENU_ITEM_MIN_HEIGHT_DP)
      setPadding(dp(HORIZONTAL_PADDING_DP), 0, dp(HORIZONTAL_PADDING_DP), 0)
      isClickable = true
      isFocusable = true
      val pressEffect = TypedValue()
      context.theme.resolveAttribute(android.R.attr.selectableItemBackground, pressEffect, true)
      setBackgroundResource(pressEffect.resourceId)
      setOnClickListener { onClick() }
    }

  override fun onLayout(
    changed: Boolean,
    left: Int,
    top: Int,
    right: Int,
    bottom: Int,
  ) {
    super.onLayout(changed, left, top, right, bottom)
    val width = right - left
    val height = bottom - top
    val location = IntArray(2)
    getLocationOnScreen(location)
    val (x, y) =
      if (anchor == null) {
        (width - menu.measuredWidth) / 2 to (height - menu.measuredHeight) / 2
      } else {
        computeMediaMenuPosition(
          (anchor.first - location[0]).toInt(),
          (anchor.second - location[1]).toInt(),
          menu.measuredWidth,
          menu.measuredHeight,
          width,
          height,
        )
      }
    menu.layout(x, y, x + menu.measuredWidth, y + menu.measuredHeight)
  }

  /** 項目が受けなかった（メニューの外の）接触だけがここへ来る。 */
  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    val closes =
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> false.also { outsideTouch.onDown(event.x, event.y, startsAtScreenEdge(event.x)) }
        MotionEvent.ACTION_MOVE -> outsideTouch.onMove(event.x, event.y)
        MotionEvent.ACTION_UP -> outsideTouch.onUp()
        MotionEvent.ACTION_CANCEL -> outsideTouch.onCancel()
        else -> false
      }
    if (closes) onClose()
    return true
  }

  /** システムの戻るジェスチャーが始まる画面の左右端か。 */
  private fun startsAtScreenEdge(x: Float): Boolean {
    val gestures =
      ViewCompat.getRootWindowInsets(this)?.getInsets(WindowInsetsCompat.Type.systemGestures()) ?: return false
    val location = IntArray(2)
    getLocationInWindow(location)
    val xInWindow = location[0] + x
    return xInWindow < gestures.left || xInWindow >= rootView.width - gestures.right
  }
}

/** 画面全体の拡大表示。指を動かさない短いタップで閉じる。 */
@SuppressLint("ViewConstructor")
class MediaPreviewLayerView(
  context: Context,
  labels: MediaLayerLabels,
  hasVideo: Boolean,
  private val onClose: () -> Unit,
) : MediaLayerView(context) {
  private val tap = LayerTapDetector(tapSlopPx)
  private val video: VideoView? = if (hasVideo) VideoView(context) else null
  private val thumbnail = fittingImage()
  private val source = fittingImage()
  private val spinner = ProgressBar(context).apply { contentDescription = labels.loading }
  private val failure =
    TextView(context).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, TEXT_SIZE_SP)
      setTextColor(Color.WHITE)
      setBackgroundColor(FAILURE_BACKGROUND)
      val padding = dp(HORIZONTAL_PADDING_DP)
      setPadding(padding, padding / 2, padding, padding / 2)
      visibility = View.GONE
    }

  init {
    setBackgroundColor(Color.BLACK)
    isClickable = true
    contentDescription = labels.close
    // サムネイルは VideoView より後に追加する（SurfaceView の上に描くため）
    video?.let { addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER)) }
    addView(thumbnail, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(source, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(spinner, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    addView(
      failure,
      LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
        .apply { setMargins(dp(HORIZONTAL_PADDING_DP), 0, dp(HORIZONTAL_PADDING_DP), dp(FAILURE_MARGIN_DP)) },
    )
  }

  private fun fittingImage(): ImageView =
    ImageView(context).apply {
      scaleType = ImageView.ScaleType.FIT_CENTER
      visibility = View.GONE
    }

  fun setThumbnail(bitmap: Bitmap?) {
    thumbnail.setImageBitmap(bitmap)
  }

  fun setSource(bitmap: Bitmap?) {
    source.setImageBitmap(bitmap)
  }

  /** 先頭から繰り返し再生する。silent（GIF と、音を出さない設定の動画）は無音で、ほかのアプリの音も止めない（API 26 以上）。 */
  fun play(
    url: String,
    silent: Boolean,
    onRendering: () -> Unit,
    onError: () -> Unit,
  ) {
    val player = video ?: return
    if (silent && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // setVideoURI より前に指定する
      player.setAudioFocusRequest(AudioManager.AUDIOFOCUS_NONE)
    }
    player.setOnPreparedListener { mediaPlayer ->
      mediaPlayer.isLooping = true
      if (silent) mediaPlayer.setVolume(0f, 0f)
      player.start()
      player.postDelayed(
        { if (player.isPlaying && player.currentPosition > 0) onRendering() },
        RENDERING_CHECK_DELAY_MS,
      )
    }
    player.setOnInfoListener { _, what, _ ->
      val started = what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START
      if (started) onRendering()
      started
    }
    player.setOnErrorListener { _, _, _ ->
      onError()
      // OS のエラーダイアログを出さない
      true
    }
    player.setVideoURI(Uri.parse(url), MEDIA_VIDEO_REQUEST_HEADERS)
  }

  fun render(
    load: MediaPreviewLoad,
    labels: MediaLayerLabels,
  ) {
    thumbnail.showIf(load.showsThumbnail)
    // 動画の本体は VideoView が描く。読み込み中も Surface が要るため表示したままにする
    source.showIf(load.showsSource && video == null)
    spinner.showIf(load.showsSpinner)
    val failed = load.failure
    if (failed != null) stopVideo()
    failure.showIf(failed != null)
    if (failed != null) {
      failure.text = if (failed == MediaFailure.PLAY_FAILED) labels.playFailed else labels.loadFailed
    }
  }

  private fun View.showIf(shown: Boolean) {
    visibility = if (shown) View.VISIBLE else View.GONE
  }

  private fun stopVideo() {
    video?.let {
      it.stopPlayback()
      it.visibility = View.GONE
    }
  }

  override fun release() {
    video?.stopPlayback()
    thumbnail.setImageDrawable(null)
    source.setImageDrawable(null)
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean = true

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> tap.onDown(event.x, event.y, event.eventTime)
      MotionEvent.ACTION_POINTER_DOWN -> tap.onPointerDown()
      MotionEvent.ACTION_MOVE -> tap.onMove(event.x, event.y)
      MotionEvent.ACTION_UP -> if (tap.onUp(event.eventTime)) performClick()
      MotionEvent.ACTION_CANCEL -> tap.onCancel()
    }
    return true
  }

  override fun performClick(): Boolean {
    super.performClick()
    onClose()
    return true
  }
}