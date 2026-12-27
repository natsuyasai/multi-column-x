package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.util.isOpenableExternally
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** WebView 内のリンクの遷移を、そのまま進める / 外部ブラウザで開く / 何もしない のどれにするかの判定。 */
class LinkNavigationTest {
  @Test
  fun `iframeの遷移は外部のURLでもそのまま進める`() {
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("https://example.com/", isMainFrame = false, isExternalSite = false))
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("intent://foo#Intent;end", isMainFrame = false, isExternalSite = false))
  }

  @Test
  fun `メインフレームの外部のhttpとhttpsは外部ブラウザで開く`() {
    assertEquals(LinkNavigation.OPEN_BROWSER, decideLinkNavigation("https://example.com/", isMainFrame = true, isExternalSite = false))
    assertEquals(LinkNavigation.OPEN_BROWSER, decideLinkNavigation("HTTP://example.com/", isMainFrame = true, isExternalSite = false))
  }

  @Test
  fun `メインフレームのXのURLはそのまま進める`() {
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("https://x.com/home", isMainFrame = true, isExternalSite = false))
  }

  @Test
  fun `メインフレームの許可していないスキームは外部にも渡さない`() {
    for (url in listOf("intent://foo#Intent;end", "market://details?id=a", "file:///sdcard/a", "javascript:alert(1)", "")) {
      assertEquals("url=$url", LinkNavigation.BLOCK, decideLinkNavigation(url, isMainFrame = true, isExternalSite = false))
    }
  }

  @Test
  fun `メールと電話のリンクは対応するアプリで開く`() {
    for (url in listOf("mailto:a@example.com", "TEL:0312345678")) {
      assertEquals("url=$url", LinkNavigation.OPEN_BROWSER, decideLinkNavigation(url, isMainFrame = true, isExternalSite = false))
      assertEquals("url=$url", LinkNavigation.OPEN_BROWSER, decideLinkNavigation(url, isMainFrame = true, isExternalSite = true))
    }
  }

  @Test
  fun `外部サイトを開いているWebViewではhttpとhttpsの遷移をその中で進める`() {
    for (url in listOf("https://www.example.com/", "http://example.com/", "https://x.com/home")) {
      assertEquals("url=$url", LinkNavigation.STAY, decideLinkNavigation(url, isMainFrame = true, isExternalSite = true))
    }
    assertEquals(LinkNavigation.BLOCK, decideLinkNavigation("intent://foo", isMainFrame = true, isExternalSite = true))
  }

  @Test
  fun `端末の他のアプリへ渡してよいスキームはhttpとhttpsとmailtoとtelだけ`() {
    assertTrue(isOpenableExternally("https://example.com/"))
    assertTrue(isOpenableExternally("http://user@example.com/"))
    assertTrue(isOpenableExternally("mailto:a@example.com"))
    assertFalse(isOpenableExternally("mailtox:a"))
    assertFalse(isOpenableExternally("content://com.example/1"))
    assertFalse(isOpenableExternally("httpsx://example.com/"))
  }

  @Test
  fun `Xのカラムでログイン画面が出たら元のページへ戻す`() {
    val xUrls =
      listOf(
        "https://x.com/home",
        "https://twitter.com/home",
        "https://mobile.twitter.com/user/status/1",
        "https://pro.x.com/",
      )
    for (url in xUrls) {
      assertTrue(url, shouldRecoverFromLogin("https://x.com/i/flow/login", recoveryUrl = url))
    }
  }

  @Test
  fun `外部サイトの中で開いたXのログイン画面からは戻さない`() {
    for (url in listOf("https://example.com/", "https://x.com.evil.example/", "about:blank")) {
      assertFalse(url, shouldRecoverFromLogin("https://x.com/i/flow/login", recoveryUrl = url))
    }
  }

  @Test
  fun `ホームを開いて未ログインのトップページへ移ったら元のページへ戻す`() {
    for (home in listOf("https://x.com/home", "https://x.com/home/", "https://twitter.com/home")) {
      assertTrue(home, shouldRecoverFromLogin("https://x.com/", recoveryUrl = home))
      assertTrue(home, shouldRecoverFromLogin("https://x.com", recoveryUrl = home))
    }
  }

  @Test
  fun `ホーム以外を開いたWebViewではトップページを未ログインとみなさない`() {
    for (url in listOf("https://x.com/", "https://x.com/notifications", "https://example.com/home")) {
      assertFalse(url, shouldRecoverFromLogin("https://x.com/", recoveryUrl = url))
    }
    assertFalse(shouldRecoverFromLogin("https://example.com/", recoveryUrl = "https://x.com/home"))
  }

  @Test
  fun `最初に開いたページのままログイン画面へ移ったら元のページへ戻す`() {
    val login = "https://x.com/i/jf/onboarding/web?redirect_after_login=%2Fnotifications&mode=login"
    assertTrue(shouldRecoverAtStart(login, "https://x.com/notifications", canGoBack = false))
    assertTrue(shouldRecoverAtStart("https://x.com/", "https://x.com/home", canGoBack = false))
    assertFalse(shouldRecoverAtStart(login, "https://example.com/", canGoBack = false))
    assertFalse(shouldRecoverAtStart("https://x.com/home", "https://x.com/home", canGoBack = false))
  }

  @Test
  fun `利用者がページを移って開いたログイン画面からは戻さない`() {
    val login = "https://x.com/i/jf/onboarding/web?mode=login"
    assertFalse(shouldRecoverAtStart(login, "https://x.com/home", canGoBack = true))
  }

  @Test
  fun `ログイン画面を開くためのWebViewとログイン以外のページでは戻さない`() {
    assertFalse(shouldRecoverFromLogin("https://x.com/login", recoveryUrl = "https://x.com/login"))
    assertFalse(shouldRecoverFromLogin("https://x.com/home", recoveryUrl = "https://x.com/home"))
  }
}