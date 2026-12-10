package com.natsuyasai.multicolumnx.media

/** 重ね表示の画面側と、その先の処理。[MediaLayerController] が呼ぶ。 */
interface MediaLayerPort {
  fun showMenu(
    items: List<MediaMenuItem>,
    labels: MediaLayerLabels,
    anchor: Pair<Float, Float>?,
  )

  /** 拡大表示を出し、サムネイルと本体の読み込みを始める。結果には token を付けて返す。 */
  fun showPreview(
    spec: MediaLayerSpec,
    token: Int,
  )

  fun render(
    load: MediaPreviewLoad,
    labels: MediaLayerLabels,
  )

  /** 重ね表示を外し、読み込みと再生を止める。 */
  fun dismiss()

  fun download(payloadJson: String)

  fun openPopup(
    sourceId: String,
    url: String,
  )

  fun evaluate(
    sourceId: String,
    script: String,
  )
}

/** 要求元のページの長押しの拡大表示へ出来事を知らせるスクリプト。 */
fun mediaPreviewCallbackScript(
  name: String,
  requestId: Long,
): String = "window.__mcxMediaPreviewTouch&&window.__mcxMediaPreviewTouch.$name($requestId)"

/**
 * 重ね表示（長押しメニューと拡大表示）の状態と操作。同時に出すのは 1 つだけ。UI スレッドからだけ使う。
 *
 * ページは要求を出すと、表示の通知（onShown）が来るまで応答待ちとして短い間だけ自動更新を持ち越す。
 * 表示した後は閉じた通知（onClosed か onPopupSelected）を受けるまで、動画の一時停止と自動更新の
 * 持ち越しを続けるため、表示を受け付けたら必ず onShown を知らせ、要求元のページが残る閉じ方では
 * 必ずどちらかの閉じた通知を知らせる。
 */
class MediaLayerController(
  private val port: MediaLayerPort,
) {
  private class Showing(
    val sourceId: String,
    val spec: MediaLayerSpec,
    val shape: ScreenShape,
  ) {
    /** 拡大表示の読み込みの状態。長押しメニューの間は null。 */
    var load: MediaPreviewLoad? = null
    var token = 0
  }

  private var showing: Showing? = null
  private var lastToken = 0

  /** バックグラウンドで閉じ、アプリに戻ってから知らせる要求。 */
  private val pendingClosed = mutableListOf<Showing>()

  val isShowing: Boolean get() = showing != null

  /** 重ね表示を出す。出ている間は何もせず false。 */
  fun show(
    sourceId: String,
    spec: MediaLayerSpec,
    multiColumn: Boolean,
    anchor: Pair<Float, Float>?,
    shape: ScreenShape,
  ): Boolean {
    if (showing != null) return false
    val next = Showing(sourceId, spec, shape)
    showing = next
    // 通知はどの表示の通知よりも先に届く。ページは受け付けられたことを知ると応答待ちを終える
    notifySource(next, "onShown")
    when (spec.mode) {
      MediaLayerMode.MENU ->
        port.showMenu(mediaMenuItems(spec, sourceId, multiColumn), spec.labels, anchor)
      MediaLayerMode.PREVIEW -> startPreview(next)
    }
    return true
  }

  /** 長押しメニューの項目が選ばれた。 */
  fun select(item: MediaMenuItem) {
    val current = showing ?: return
    if (current.load != null) return
    when (item) {
      MediaMenuItem.ENLARGE -> {
        port.dismiss()
        startPreview(current)
      }
      MediaMenuItem.DOWNLOAD -> {
        val payload = current.spec.downloadPayload ?: return
        close()
        port.download(payload)
      }
      MediaMenuItem.POPUP -> {
        val url = current.spec.popupUrl ?: return
        showing = null
        port.dismiss()
        notifySource(current, "onPopupSelected")
        port.openPopup(current.sourceId, url)
      }
    }
  }

  /** 利用者の操作などで閉じる。 */
  fun close() {
    val current = showing ?: return
    showing = null
    port.dismiss()
    notifySource(current, "onClosed")
  }

  /** 端末の戻る操作。出ていれば閉じて true。 */
  fun handleBack(): Boolean {
    if (showing == null) return false
    close()
    return true
  }

  /** 画面の向きや大きさが、出したときから変わっていれば閉じる。 */
  fun configurationChanged(shape: ScreenShape) {
    val current = showing ?: return
    if (current.shape != shape) close()
  }

  /** アプリがバックグラウンドになった。閉じて音を止め、ページへの通知は戻るまで待つ（背景で動画を再開しない）。 */
  fun background() {
    val current = showing ?: return
    showing = null
    port.dismiss()
    pendingClosed.add(current)
  }

  fun foreground() {
    val pending = pendingClosed.toList()
    pendingClosed.clear()
    pending.forEach { notifySource(it, "onClosed") }
  }

  /** 要求元の WebView が無くなった、または隠れた。知らせる先が無いため通知しない。 */
  fun sourceRemoved(sourceId: String) {
    pendingClosed.removeAll { it.sourceId == sourceId }
    if (showing?.sourceId != sourceId) return
    showing = null
    port.dismiss()
  }

  /** 要求元のカラムが非表示になった。ページは WebView が残るため、閉じて閉じた通知を送る。 */
  fun sourceHidden(sourceId: String) {
    if (showing?.sourceId == sourceId) close()
  }

  fun thumbnailResult(
    token: Int,
    ok: Boolean,
  ) {
    val current = previewFor(token) ?: return
    val load = current.load ?: return
    apply(current, load.thumbnailResult(ok))
  }

  fun sourceResult(
    token: Int,
    ok: Boolean,
  ) {
    val current = previewFor(token) ?: return
    val load = current.load ?: return
    val next = load.sourceResult(ok)
    // 動画の再生が始まったら、ページの動画を一時停止させる。GIF は無音なので止めない
    val startsPlaying =
      current.spec.kind == MediaKind.VIDEO &&
        load.source == LoadState.PENDING &&
        next.source == LoadState.LOADED
    if (startsPlaying) notifySource(current, "onPlaying")
    apply(current, next)
  }

  /** token の拡大表示が出ていればそれを返す。古い読み込みの結果は捨てる。 */
  private fun previewFor(token: Int): Showing? = showing?.takeIf { it.load != null && it.token == token }

  private fun startPreview(target: Showing) {
    target.token = ++lastToken
    target.load = MediaPreviewLoad.start(target.spec.kind, target.spec.sourceUrl != null)
    port.showPreview(target.spec, target.token)
    val load = target.load
    if (showing === target && load != null) port.render(load, target.spec.labels)
  }

  private fun apply(
    current: Showing,
    next: MediaPreviewLoad,
  ) {
    current.load = next
    if (next.shouldClose) close() else port.render(next, current.spec.labels)
  }

  private fun notifySource(
    target: Showing,
    name: String,
  ) {
    port.evaluate(target.sourceId, mediaPreviewCallbackScript(name, target.spec.requestId))
  }
}