package com.natsuyasai.multicolumnx.videodownload

import com.natsuyasai.multicolumnx.SourceText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 進捗サービスの終了処理が、直後に届いた次の開始を巻き込まないことの契約テスト。
 * 引数なしの stopSelf() は最新の開始ごと止めてしまい、startForeground が呼ばれずにクラッシュしうる。
 */
class VideoDownloadForegroundServiceContractTest {
  private val source =
    SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/videodownload/VideoDownloadForegroundService.kt").readText())

  @Test
  fun `終了の処理は受け取った開始IDを渡してサービスを止める`() {
    assertTrue("stopSelf(startId) を呼ぶ", source.contains("stopSelf(startId)"))
    assertFalse("引数なしの stopSelf() を呼ばない", Regex("""stopSelf\(\s*\)""").containsMatchIn(source))
  }

  @Test
  fun `終了の処理にonStartCommandの開始IDが渡る`() {
    assertTrue(source.contains("ACTION_FINISH -> handleFinish(startId)"))
  }

  @Test
  fun `進捗の通知は表示方針の指定をそのまま使う`() {
    assertTrue(source.contains("setForegroundServiceBehavior(spec.foregroundServiceBehavior)"))
    assertEquals(1, Regex("""videoDownloadProgressNotificationSpec\(\)""").findAll(source).count())
  }

  private fun body(name: String): String {
    val at = source.indexOf("fun $name(")
    assertTrue("$name がある想定", at >= 0)
    val open = source.indexOf('{', at)
    return source.substring(open, SourceText.matchingEnd(source, open))
  }

  @Test
  fun `時間制限に達したらサービスを止める`() {
    // 止めないと OS がアプリを異常終了させる
    assertTrue(body("onTimeout").contains("stopSelf(lastStartId)"))
  }

  @Test
  fun `前面への昇格に失敗してもアプリを落とさずサービスを止める`() {
    val start = body("handleStart")
    assertTrue(start.indexOf("try") in 0 until start.indexOf("startForeground("))
    assertTrue(start.substringAfter("catch").contains("stopSelf"))
  }
}