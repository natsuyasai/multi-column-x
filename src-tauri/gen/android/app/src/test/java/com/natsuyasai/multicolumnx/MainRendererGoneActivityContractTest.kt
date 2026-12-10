package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * メイン UI の描画プロセスが落ちたときの MainActivity の処理の契約テスト。
 *
 * - onResume は、前面に戻って作り直す分岐をカラムの作り直しの通知より先に置き、その分岐を通ったら戻る
 * - 戻る操作は、案内中の判定を既存の処理より先に行う
 * - 案内の閉じるボタンと戻る操作は finishAndRemoveTask でアプリを終了する
 * - 生成コードから呼ばれる onMainRendererGone は、例外を外へ出さない
 */
class MainRendererGoneActivityContractTest {
  private val source = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt").readText())

  /** header に一致する宣言の本体（波括弧の中）を返す。 */
  private fun body(header: Regex): String {
    val found = header.findAll(source).toList()
    assertEquals("${header.pattern} が 1 つだけ見つかる想定", 1, found.size)
    val open = found.single().range.last
    return source.substring(open + 1, SourceText.matchingEnd(source, open) - 1)
  }

  private fun fn(name: String) = body(Regex("""\bfun\s+$name\s*\([^)]*\)\s*(?::\s*\w+\s*)?\{"""))

  @Test
  fun `onResumeは前面に戻って作り直す分岐をカラムの作り直しの通知より先に置き通ったら戻る`() {
    val b = fn("onResume")
    val superResume = b.indexOf("super.onResume()")
    val foreground = b.indexOf("isInForeground = true")
    val recoveryCheck = b.indexOf("mainRendererRecovery.onForeground()")
    val recreate = b.indexOf("recreate()")
    val returned = b.indexOf("return", recreate)
    val media = b.indexOf("mediaLayer.controller.foreground()")
    val column = b.indexOf("columnRendererRecovery.onForeground()")
    assertTrue("super.onResume() が先頭側にある", superResume in 0 until foreground)
    assertTrue("前面扱いにした後で判定する", foreground in 0 until recoveryCheck)
    assertTrue("作り直しの後で return する", recoveryCheck in 0 until recreate && recreate in 0 until returned)
    assertTrue("return の後に既存の拡大表示の再開がある", returned in 0 until media)
    assertTrue("カラムの作り直しの通知は最後", media in 0 until column)
    assertTrue("判定の結果は RECREATE かどうかで分ける", b.contains("MainRendererRecovery.Action.RECREATE"))
  }

  @Test
  fun `戻る操作は案内中の判定を既存の処理より先に行いfinishAndRemoveTaskで終了する`() {
    val b = body(Regex("""override\s+fun\s+handleOnBackPressed\s*\(\s*\)\s*\{"""))
    val check = b.indexOf("mainRendererRecovery.backAction()")
    val finish = b.indexOf("finishAndRemoveTask()")
    val media = b.indexOf("mediaLayer.controller.handleBack()")
    assertTrue("案内中の判定がある", check >= 0)
    assertTrue("判定の直後に finishAndRemoveTask する", check < finish)
    assertTrue("判定は拡大表示を閉じる処理より先", finish < media)
  }

  @Test
  fun `案内は破棄済みの画面では何もせず閉じるボタンでfinishAndRemoveTaskを呼ぶ`() {
    val b = fn("showMainRendererGoneNotice")
    val guard = b.indexOf("isDestroyed")
    val add = b.indexOf("contentRoot.addView(")
    assertTrue("addView の前に isDestroyed を確認する", guard in 0 until add)
    assertTrue("閉じるボタンが finishAndRemoveTask を呼ぶ", b.contains("setOnClickListener") && b.contains("finishAndRemoveTask()"))
  }

  @Test
  fun `onMainRendererGoneは全体をtryで囲み例外を外へ出さない`() {
    val b = fn("onMainRendererGone").trim()
    assertTrue("try で始まる", b.startsWith("try"))
    assertTrue("catch で終わる処理を持つ", Regex("""\bcatch\s*\(""").containsMatchIn(b))
    assertTrue("判定の結果で作り直しと案内を分ける", b.contains("recreate()") && b.contains("showMainRendererGoneNotice()"))
  }
}