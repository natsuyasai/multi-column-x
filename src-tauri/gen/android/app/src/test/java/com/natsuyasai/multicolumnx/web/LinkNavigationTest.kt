package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.util.isBrowsableUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** WebView 内のリンクの遷移を、そのまま進める / 外部ブラウザで開く / 何もしない のどれにするかの判定。 */
class LinkNavigationTest {
  @Test
  fun `iframeの遷移は外部のURLでもそのまま進める`() {
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("https://example.com/", isMainFrame = false))
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("intent://foo#Intent;end", isMainFrame = false))
  }

  @Test
  fun `メインフレームの外部のhttpとhttpsは外部ブラウザで開く`() {
    assertEquals(LinkNavigation.OPEN_BROWSER, decideLinkNavigation("https://example.com/", isMainFrame = true))
    assertEquals(LinkNavigation.OPEN_BROWSER, decideLinkNavigation("HTTP://example.com/", isMainFrame = true))
  }

  @Test
  fun `メインフレームのXのURLはそのまま進める`() {
    assertEquals(LinkNavigation.STAY, decideLinkNavigation("https://x.com/home", isMainFrame = true))
  }

  @Test
  fun `メインフレームのhttpとhttps以外のスキームは外部にも渡さない`() {
    for (url in listOf("intent://foo#Intent;end", "market://details?id=a", "file:///sdcard/a", "javascript:alert(1)", "")) {
      assertEquals("url=$url", LinkNavigation.BLOCK, decideLinkNavigation(url, isMainFrame = true))
    }
  }

  @Test
  fun `外部ブラウザへ渡してよいのはhttpとhttpsだけ`() {
    assertTrue(isBrowsableUrl("https://example.com/"))
    assertTrue(isBrowsableUrl("http://user@example.com/"))
    assertFalse(isBrowsableUrl("content://com.example/1"))
    assertFalse(isBrowsableUrl("httpsx://example.com/"))
  }
}