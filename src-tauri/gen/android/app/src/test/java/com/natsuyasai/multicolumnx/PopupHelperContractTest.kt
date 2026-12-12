package com.natsuyasai.multicolumnx

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 新しいウィンドウ用の補助 WebView が、作成・行き先の受け取り・描画プロセスの異常終了のそれぞれで
 * 破棄の仕組み（PopupHelperSlot）に繋がっていることの契約テスト。
 */
class PopupHelperContractTest {
  private val mainActivity = File("src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt")
  private val chromeClient = File("src/main/java/com/natsuyasai/multicolumnx/web/ExternalLinkWebChromeClient.kt")

  /** 補助 WebView を作る onCreateWindow を持つ WebChromeClient のソース。 */
  private fun chromeClientCode(): String = maskedCode(chromeClient)

  /** 描画プロセスの異常終了の後始末（handleRendererGone）を持つ MainActivity のソース。 */
  private fun code(): String = maskedCode(mainActivity)

  private fun maskedCode(file: File): String {
    assertTrue("${file.path} が見つかりません", file.exists())
    return SourceText.mask(file.readText())
  }

  /** `fun name(` で始まる宣言の本体（波括弧の中身）を返す。 */
  private fun body(
    code: String,
    header: Regex,
  ): String {
    val m = header.find(code)
    assertTrue("宣言 ${header.pattern} が見つかりません", m != null)
    val open = m!!.range.last
    return code.substring(open + 1, SourceText.matchingEnd(code, open) - 1)
  }

  private val onCreateWindow = Regex("""override\s+fun\s+onCreateWindow\s*\([^)]*\)\s*:\s*Boolean\s*\{""")
  private val helperClient = Regex(""":\s*WebViewClient\s*\(\s*\)\s*\{""")
  private val handleRendererGone = Regex("""private\s+fun\s+handleRendererGone\s*\([^)]*\)\s*\{""")

  @Test
  fun `補助画面は行き先を受け渡す前に覚えられ前のものが入れ替えで破棄される`() {
    val body = body(chromeClientCode(), onCreateWindow)
    val replace = body.indexOf("popupHelperSlot.replace(helper)")
    val transport = body.indexOf("transport.webView = helper")
    assertTrue("onCreateWindow が popupHelperSlot.replace(helper) を呼びません", replace >= 0)
    assertTrue("transport.webView = helper が見つかりません", transport >= 0)
    assertTrue("replace は transport への代入より前でなければなりません", replace < transport)
  }

  @Test
  fun `補助画面が行き先を受け取ったあと遷移処理を済ませてから破棄の仕組みに渡す`() {
    val onCreate = body(chromeClientCode(), onCreateWindow)
    val client = helperClient.find(onCreate)
    assertTrue("補助 WebView の WebViewClient が見つかりません", client != null)
    val open = client!!.range.last
    val clientBody = onCreate.substring(open + 1, SourceText.matchingEnd(onCreate, open) - 1)
    val finish = clientBody.indexOf("popupHelperSlot.finish(helperView)")
    val ret = clientBody.indexOf("return true")
    assertTrue("shouldOverrideUrlLoading が popupHelperSlot.finish(helperView) を呼びません", finish >= 0)
    assertTrue("finish は return true より前でなければなりません", ret < 0 || finish < ret)
    val openBrowser = clientBody.indexOf("openUrlInBrowser(url)")
    assertTrue("finish は既存の遷移処理のあとでなければなりません", openBrowser in 0 until finish)
  }

  @Test
  fun `描画プロセスが落ちた補助画面は覚えている参照から外してから破棄される`() {
    val body = body(code(), handleRendererGone)
    val forget = body.indexOf("popupHelperSlot.forget(view)")
    val destroy = body.lastIndexOf("view.destroy()")
    assertTrue("handleRendererGone が popupHelperSlot.forget(view) を呼びません", forget >= 0)
    assertTrue("forget は最後の view.destroy() より前でなければなりません", forget < destroy)
  }

  @Test
  fun `補助画面の破棄の予約に画面に付いていないビューのpostを使わない`() {
    val body = body(chromeClientCode(), onCreateWindow)
    assertTrue("helper.post は画面に付いていない View では実行されません", !Regex("""helper\s*\.\s*post""").containsMatchIn(body))
    assertTrue("helperView.post は画面に付いていない View では実行されません", !Regex("""helperView\s*\.\s*post""").containsMatchIn(body))
  }
}