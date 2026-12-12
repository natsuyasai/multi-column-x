package com.natsuyasai.multicolumnx.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 重ね表示の状態と操作（MediaLayerController）の単体テスト。画面側は呼ばれた順を記録する代役を使う。 */
class MediaLayerControllerTest {
  private class FakePort : MediaLayerPort {
    val calls = mutableListOf<String>()
    var token = 0
    var load: MediaPreviewLoad? = null
    var previewSpec: MediaLayerSpec? = null

    override fun showMenu(
      items: List<MediaMenuItem>,
      labels: MediaLayerLabels,
      anchor: Pair<Float, Float>?,
    ) {
      calls.add("menu ${items.joinToString(",")} $anchor")
    }

    override fun showPreview(
      spec: MediaLayerSpec,
      token: Int,
    ) {
      this.token = token
      previewSpec = spec
      calls.add("preview ${spec.kind}")
    }

    override fun render(
      load: MediaPreviewLoad,
      labels: MediaLayerLabels,
    ) {
      this.load = load
      calls.add("render")
    }

    override fun dismiss() {
      calls.add("dismiss")
    }

    override fun download(payloadJson: String) {
      calls.add("download $payloadJson")
    }

    override fun openPopup(
      sourceId: String,
      url: String,
    ) {
      calls.add("popup $sourceId $url")
    }

    override fun evaluate(
      sourceId: String,
      script: String,
    ) {
      calls.add("eval $sourceId $script")
    }

    fun evaluated(): List<String> = calls.filter { it.startsWith("eval ") }
  }

  private val port = FakePort()
  private val controller = MediaLayerController(port)
  private val portrait = ScreenShape(1, 411, 890, 411)
  private val landscape = ScreenShape(2, 890, 411, 411)

  private fun show(
    spec: MediaLayerSpec,
    source: String = "column-1",
  ) = controller.show(source, spec, true, 10f to 20f, portrait)

  /** 動画のメニューから拡大表示を出す。 */
  private fun enlargeVideo(spec: MediaLayerSpec = testVideoSpec()) {
    show(spec)
    controller.select(MediaMenuItem.ENLARGE)
    port.calls.clear()
  }

  private fun callback(
    name: String,
    source: String = "column-1",
  ) = "eval $source ${mediaPreviewCallbackScript(name, 7)}"

  @Test
  fun `メニューを出した時点の音の設定のまま拡大表示が出る`() {
    show(testVideoSpec(sound = false))

    controller.select(MediaMenuItem.ENLARGE)

    assertEquals(false, port.previewSpec?.sound)
    assertEquals(true, port.previewSpec?.playsSilently())
  }

  @Test
  fun `音なしの動画でも再生を始めるとカラムの同じ動画が一時停止し閉じると再開する`() {
    enlargeVideo(testVideoSpec(sound = false))

    controller.sourceResult(port.token, true)
    controller.close()

    assertEquals(listOf(callback("onPlaying"), callback("onClosed")), port.evaluated())
  }

  @Test
  fun `ページへの通知は受け口がある場合だけ要求の番号を渡す`() {
    assertEquals(
      "window.__mcxMediaPreviewTouch&&window.__mcxMediaPreviewTouch.onClosed(7)",
      mediaPreviewCallbackScript("onClosed", 7),
    )
  }

  @Test
  fun `画像を長押しすると画面全体の拡大表示が出て指を離しても残る`() {
    assertTrue(show(testPhotoSpec()))

    assertEquals(listOf(callback("onShown"), "preview PHOTO", "render"), port.calls)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `動画やgifを長押しすると拡大表示を含むメニューが出る`() {
    show(testVideoSpec())

    assertEquals(listOf(callback("onShown"), "menu ENLARGE,DOWNLOAD,POPUP (10.0, 20.0)"), port.calls)
  }

  @Test
  fun `表示を受け付けたら要求元のページに表示を知らせてから重ね表示を出す`() {
    show(testPhotoSpec())

    assertEquals(callback("onShown"), port.calls.first())
    assertEquals(listOf(callback("onShown")), port.evaluated())
  }

  @Test
  fun `表示を受け付けなかった要求は表示を知らせない`() {
    show(testPhotoSpec())
    port.calls.clear()

    assertFalse(show(testVideoSpec(), "column-2"))

    assertEquals(emptyList<String>(), port.evaluated())
  }

  @Test
  fun `表示の通知は閉じた通知より先に届く`() {
    show(testPhotoSpec())
    controller.close()

    assertEquals(listOf(callback("onShown"), callback("onClosed")), port.evaluated())
  }

  @Test
  fun `メニューの拡大表示を選ぶと画面全体の拡大表示が出る`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.select(MediaMenuItem.ENLARGE)

    assertEquals(listOf("dismiss", "preview VIDEO", "render"), port.calls)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `重ね表示は同時に1つだけである`() {
    show(testPhotoSpec())
    port.calls.clear()

    assertFalse(show(testVideoSpec(), "column-2"))

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `拡大表示を出している間のメニューの選択は無視する`() {
    enlargeVideo()

    controller.select(MediaMenuItem.DOWNLOAD)

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `ダウンロードを選ぶと閉じてから保存する`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.select(MediaMenuItem.DOWNLOAD)

    assertEquals(listOf("dismiss", callback("onClosed"), "download download"), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `ポップアップで表示を選ぶとページに知らせてからポップアップを開き閉じた通知は送らない`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.select(MediaMenuItem.POPUP)

    assertEquals(
      listOf("dismiss", callback("onPopupSelected"), "popup column-1 $TEST_PAGE_URL"),
      port.calls,
    )
    assertFalse(controller.isShowing)
  }

  @Test
  fun `長押しメニューは下の画面に影響せず閉じる_外の操作`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.close()

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `長押しメニューは下の画面に影響せず閉じる_端末の戻る操作`() {
    show(testVideoSpec())
    port.calls.clear()

    assertTrue(controller.handleBack())

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
  }

  @Test
  fun `拡大表示はタップか戻る操作で閉じる`() {
    show(testPhotoSpec())
    port.calls.clear()

    assertTrue(controller.handleBack())
    assertFalse(controller.handleBack())
    controller.close()

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
  }

  @Test
  fun `先にサムネイルが拡大され高解像度が読めたら差し替わる`() {
    show(testPhotoSpec())
    assertTrue(port.load!!.showsSpinner)

    controller.thumbnailResult(port.token, true)
    assertTrue(port.load!!.showsThumbnail)

    controller.sourceResult(port.token, true)
    assertTrue(port.load!!.showsSource)
    assertEquals(listOf(callback("onShown")), port.evaluated())
  }

  @Test
  fun `高解像度の画像の読み込みに失敗するとサムネイルのままになる`() {
    show(testPhotoSpec())

    controller.thumbnailResult(port.token, true)
    controller.sourceResult(port.token, false)

    assertTrue(port.load!!.showsThumbnail)
    assertEquals(MediaFailure.LOAD_FAILED, port.load!!.failure)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `サムネイルも表示できない場合は拡大表示が閉じる`() {
    show(testPhotoSpec())
    controller.thumbnailResult(port.token, false)
    port.calls.clear()

    controller.sourceResult(port.token, false)

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `閉じた後と出し直す前の読み込みの結果は捨てる`() {
    show(testPhotoSpec())
    val old = port.token
    controller.close()
    show(testPhotoSpec())
    port.calls.clear()

    controller.thumbnailResult(old, false)
    controller.sourceResult(old, false)

    assertEquals(emptyList<String>(), port.calls)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `メニューの間の読み込みの結果は捨てる`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.sourceResult(0, true)

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `拡大表示で動画を再生するとカラムの同じ動画が一時停止し閉じると再開する`() {
    enlargeVideo()

    controller.sourceResult(port.token, true)
    controller.sourceResult(port.token, true)
    controller.close()

    assertEquals(listOf(callback("onPlaying"), callback("onClosed")), port.evaluated())
  }

  @Test
  fun `gifの拡大表示ではカラムの音ありの動画は止まらない`() {
    enlargeVideo(testVideoSpec(kind = MediaKind.GIF))

    controller.sourceResult(port.token, true)

    assertEquals(emptyList<String>(), port.evaluated())
  }

  @Test
  fun `再生に失敗した動画は再生の開始を知らせない`() {
    enlargeVideo()

    controller.sourceResult(port.token, false)
    controller.sourceResult(port.token, true)

    assertEquals(emptyList<String>(), port.evaluated())
  }

  @Test
  fun `再生できない動画はサムネイルの拡大表示のままになる`() {
    enlargeVideo(testVideoSpec(sourceUrl = null))

    controller.thumbnailResult(port.token, true)

    assertTrue(port.load!!.showsThumbnail)
    assertEquals(MediaFailure.PLAY_FAILED, port.load!!.failure)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `拡大表示中は元のカラムの自動更新が持ち越される_画面の向きや大きさの変化で閉じて知らせる`() {
    enlargeVideo()

    controller.configurationChanged(portrait)
    assertTrue(controller.isShowing)
    controller.configurationChanged(landscape)

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `重ね表示が無いときの画面の変化では何もしない`() {
    controller.configurationChanged(landscape)

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `拡大表示中は元のカラムの自動更新が持ち越される_バックグラウンドで閉じた通知は戻ってから送る`() {
    enlargeVideo()

    controller.background()

    assertEquals(listOf("dismiss"), port.calls)
    assertFalse(controller.isShowing)

    controller.foreground()
    controller.foreground()

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
  }

  @Test
  fun `何も出ていないときのバックグラウンドと復帰では何もしない`() {
    controller.background()
    controller.foreground()

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `要求元が無くなった場合は通知せずに閉じる`() {
    show(testPhotoSpec())
    port.calls.clear()

    controller.sourceRemoved("column-2")
    assertTrue(controller.isShowing)
    controller.sourceRemoved("column-1")

    assertEquals(listOf("dismiss"), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `バックグラウンドの間に要求元が無くなった場合は戻っても通知しない`() {
    show(testPhotoSpec())
    controller.background()
    port.calls.clear()

    controller.sourceRemoved("column-1")
    controller.foreground()

    assertEquals(emptyList<String>(), port.calls)
  }

  @Test
  fun `要求元のカラムが非表示になったら閉じて閉じた通知を送る`() {
    show(testPhotoSpec())
    port.calls.clear()

    controller.sourceHidden("column-1")

    assertEquals(listOf("dismiss", callback("onClosed")), port.calls)
    assertFalse(controller.isShowing)
  }

  @Test
  fun `別のカラムが非表示になっても閉じない`() {
    show(testVideoSpec())
    port.calls.clear()

    controller.sourceHidden("column-2")

    assertEquals(emptyList<String>(), port.calls)
    assertTrue(controller.isShowing)
  }

  @Test
  fun `重ね表示が無いときにカラムが非表示になっても何もしない`() {
    controller.sourceHidden("column-1")

    assertEquals(emptyList<String>(), port.calls)
  }
}