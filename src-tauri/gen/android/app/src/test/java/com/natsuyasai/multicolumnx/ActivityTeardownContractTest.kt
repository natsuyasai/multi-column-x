package com.natsuyasai.multicolumnx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 画面（Activity）の破棄で WebView を残さないための契約テスト。
 *
 * - MainActivity.onDestroy が全種類の WebView を破棄対象にする
 * - 破棄済みの画面に届いた、WebView を作る・表示する要求は何もしない
 *   （破棄の処理が使う削除の入口には確認を付けない）
 * - AddAccount も画面の破棄でログイン用の WebView を破棄する
 */
class ActivityTeardownContractTest {
  private val addAccountSource = SourceText.mask(File("src/main/java/com/natsuyasai/multicolumnx/account/AddAccount.kt").readText())
  private val sourceRoot = "src/main/java/com/natsuyasai/multicolumnx/"
  private val mainSource = SourceText.mask(File("${sourceRoot}MainActivity.kt").readText())

  // WebView を作る・画面へ足す処理を持つファイル（MainActivity と、そこから分離したクラス）。
  private val creatorFiles =
    listOf(
      "MainActivity.kt",
      "swipe/SwipeBarController.kt",
      "web/WebViewFactory.kt",
      "web/ExternalLinkWebChromeClient.kt",
      "media/MediaLayerHost.kt",
      "popup/PopupWebViewManager.kt",
      "column/ColumnWebViewManager.kt",
    )
  private val creatorFunctions: List<Pair<String, Fn>> by lazy {
    creatorFiles.flatMap { path -> functions(SourceText.mask(File(sourceRoot + path).readText())).map { path to it } }
  }

  private class Fn(
    val name: String,
    val body: String,
  )

  private val funHeader = Regex("""\bfun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\w+)\s*\(""")

  /** 本体が波括弧のすべての関数を（入れ子も含めて）取り出す。 */
  private fun functions(code: String): List<Fn> =
    funHeader
      .findAll(code)
      .mapNotNull { m ->
        val openParen = m.range.last
        var depth = 0
        var k = openParen
        while (k < code.length) {
          if (code[k] == '(') depth++
          if (code[k] == ')') {
            depth--
            if (depth == 0) break
          }
          k++
        }
        var j = k + 1
        while (j < code.length && code[j] != '{' && code[j] != '=') j++
        if (j >= code.length || code[j] == '=') return@mapNotNull null
        Fn(m.groupValues[1], code.substring(j, SourceText.matchingEnd(code, j)))
      }.toList()

  private fun main(name: String): Fn {
    val found = functions(mainSource).filter { it.name == name }
    assertEquals("MainActivity の $name が 1 つだけ見つかる想定", 1, found.size)
    return found.single()
  }

  /** 機能を分離したクラスに実装がある関数はそちらの本体を、無ければ MainActivity の本体を返す（1 つだけ見つかる想定）。 */
  private fun implementation(name: String): Fn {
    val found = creatorFunctions.filter { it.second.name == name }
    val others = found.filter { it.first != "MainActivity.kt" }
    val picked = others.ifEmpty { found }
    assertEquals("$name の実装が 1 つだけ見つかる想定（検出: ${found.map { it.first }}）", 1, picked.size)
    return picked.single().second
  }

  /** [path] のファイルにある [name] の関数（1 つだけ見つかる想定）。 */
  private fun inFile(
    path: String,
    name: String,
  ): Fn {
    val found = creatorFunctions.filter { it.first == path && it.second.name == name }
    assertEquals("$path の $name が 1 つだけ見つかる想定", 1, found.size)
    return found.single().second
  }

  /** MainActivity の窓口と分離したクラスの実装を含む、同名の関数すべて。 */
  private fun allDefinitions(name: String): List<Fn> {
    val found = creatorFunctions.filter { it.second.name == name }.map { it.second }
    assertTrue("$name の定義が見つかる想定", found.isNotEmpty())
    return found
  }

  @Test
  fun `onDestroyが全種類のWebViewを破棄対象にしsuperを必ず呼ぶ`() {
    val destroy = main("onDestroy").body
    // 破棄の本体は、メイン UI 異常終了の案内でも使う共通の関数
    assertTrue("onDestroy が teardownWebViews を呼ぶ", destroy.contains("teardownWebViews()"))
    val body = main("teardownWebViews").body
    assertTrue("WebViewTeardown を使う", body.contains("WebViewTeardown"))
    for (name in listOf(
      "columnWebViewManager.takeAllForTeardown()",
      "popupWebViewManager.takeAllForTeardown()",
      "popupHelperSlot",
      "mainWebView",
    )) {
      assertTrue("onDestroy が $name を扱う", body.contains(name))
    }
    // 管理表から外してから破棄する（途中の例外で表に残さない）。カラムとポップアップの表は取り出しの中で空にする
    assertTrue("onDestroy が mainWebView = null で参照を空にする", body.contains("mainWebView = null"))
    val columnTake = inFile("column/ColumnWebViewManager.kt", "takeAllForTeardown").body
    for (clear in listOf("columnWebViews.clear()", "activeColumnWebViewId = null")) {
      assertTrue("カラムの takeAllForTeardown が $clear で表を空にする", columnTake.contains(clear))
    }
    val popupTake = inFile("popup/PopupWebViewManager.kt", "takeAllForTeardown").body
    for (clear in listOf("popupWebViews.clear()", "persistentComposeWebView = null")) {
      assertTrue("ポップアップの takeAllForTeardown が $clear で表を空にする", popupTake.contains(clear))
    }
    val run = body.indexOf(".run(targets)")
    for (take in listOf("columnWebViewManager.takeAllForTeardown()", "popupWebViewManager.takeAllForTeardown()")) {
      assertTrue("$take は破棄より前に呼んで表を空にする", body.indexOf(take) in 0 until run)
    }
    assertTrue("mainWebView = null は破棄より前", body.indexOf("mainWebView = null") in 0 until run)
    // カラム・ポップアップ・退避中の投稿画面・メイン UI のそれぞれが破棄の対象になる
    assertTrue("破棄の対象を 4 種類登録する", Regex("""WebViewTeardown\.Target\(""").findAll(body).count() >= 4)
    assertTrue("登録した対象を実行する", body.contains(".run(targets)"))
    val finallyAt = destroy.indexOf("finally")
    assertTrue("super.onDestroy() を finally の中で呼ぶ", finallyAt >= 0 && destroy.indexOf("super.onDestroy()", finallyAt) > finallyAt)
    assertEquals("super.onDestroy() は 1 回だけ", 1, Regex("""super\.onDestroy\(\)""").findAll(destroy).count())
    assertFalse("構成の変更かどうかで分岐しない", destroy.contains("isChangingConfigurations") || body.contains("isChangingConfigurations"))
  }

  @Test
  fun `WebViewを作る入口は破棄済みの画面では何もしない`() {
    val triggers = listOf("WebView(this", "WebView(context", "newConfiguredWebView(", "contentRoot.addView(", "contentRoot().addView(")
    val targets =
      creatorFunctions.map { it.second }.filter { fn ->
        fn.name != "newConfiguredWebView" && triggers.any { fn.body.contains(it) }
      }
    val names = targets.map { it.name }.toSet()
    for (required in listOf("createColumnWebView", "createPopupWebView", "onCreateWindow", "setSwipeBarOverlay")) {
      assertTrue("$required が検査対象として検出される（検出: $names）", required in names)
    }
    for (fn in targets) {
      val firstTrigger = triggers.map { fn.body.indexOf(it) }.filter { it >= 0 }.min()
      val guard = fn.body.indexOf("isDestroyed")
      assertTrue("${fn.name} は WebView を作る前に isDestroyed を確認する", guard in 0 until firstTrigger)
      val ui = fn.body.indexOf("runOnUiThread")
      if (ui >= 0) {
        val inUi = fn.body.indexOf("isDestroyed", ui)
        assertTrue("${fn.name} は UI スレッドの処理の中でも isDestroyed を確認する", inUi in 0 until firstTrigger)
      }
    }
  }

  @Test
  fun `表示と拡大表示の入口も破棄済みの画面では何もしない`() {
    for (name in listOf("reshowPopupWebView", "showMediaLayer", "showColumnWebView")) {
      assertTrue("$name は isDestroyed を確認する", implementation(name).body.contains("isDestroyed"))
    }
  }

  @Test
  fun `破棄の処理が使う削除や結果待ちの入口には確認を付けない`() {
    val names =
      listOf(
        "removeColumnWebView",
        "removePopupWebView",
        "hidePopupWebView",
        "closeTopPopupWebView",
        "launchAddAccount",
        "launchReauthAccount",
        "startBackupExport",
        "startBackupImport",
        "requestVideoNotificationPermission",
        "pickVideoDestination",
        "writeVideoToDestination",
        "deleteVideoDestination",
      )
    for (name in names) {
      for (fn in allDefinitions(name)) {
        assertFalse("$name に isDestroyed の確認を付けない", fn.body.contains("isDestroyed"))
      }
    }
  }

  @Test
  fun `AddAccountが画面の破棄でログイン用のWebViewを破棄する`() {
    val onDestroy = functions(addAccountSource).filter { it.name == "onDestroy" }
    assertEquals("AddAccount に onDestroy がある", 1, onDestroy.size)
    val body = onDestroy.single().body
    assertTrue("webViewRef を取り出す", body.contains("webViewRef"))
    assertTrue("WebView を破棄する", body.contains("destroy"))
    assertTrue("super.onDestroy() を呼ぶ", body.contains("super.onDestroy()"))
  }
}