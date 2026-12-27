package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** isLoginUrl（ログイン画面 URL 判定）の純粋ロジックテスト。 */
class LoginUrlTest {
  @Test
  fun `x_com_login_パスはログインURL判定でtrueを返す`() {
    assertTrue(isLoginUrl("https://x.com/login"))
  }

  @Test
  fun `x_com_i_flow_login_パスはログインURL判定でtrueを返す`() {
    assertTrue(isLoginUrl("https://x.com/i/flow/login"))
  }

  @Test
  fun `twitter_com_login_パスはログインURL判定でtrueを返す`() {
    assertTrue(isLoginUrl("https://twitter.com/login"))
  }

  @Test
  fun `移転後のログイン画面のURLはログインURLである`() {
    val urls =
      listOf(
        "https://x.com/i/jf/onboarding/web?mode=login",
        "https://x.com/i/jf/onboarding/web?redirect_after_login=%2Fnotifications&mode=login",
        "https://x.com/i/jf/onboarding/web/?mode=login#top",
      )
    for (url in urls) assertTrue(url, isLoginUrl(url))
  }

  @Test
  fun `iの下のログインらしい形のURLは今後パスが変わってもログインURLである`() {
    val urls =
      listOf(
        "https://x.com/i/account/login",
        "https://x.com/i/new/web?mode=login",
        "https://x.com/i/new/web?redirect_after_login=%2Fhome",
      )
    for (url in urls) assertTrue(url, isLoginUrl(url))
  }

  @Test
  fun `ログイン以外の画面はログインURLではない`() {
    val urls =
      listOf(
        "https://x.com/",
        "https://x.com/i/jf/onboarding/web?mode=signup",
        "https://x.com/i/jf/onboarding/web",
        "https://x.com/i/jf/onboarding/web?xmode=login",
        "https://x.com/i/jf/onboarding/web?mode=login2",
        "https://x.com/i/jf/onboarding/web#mode=login",
        "https://x.com/search?q=mode=login",
        "https://x.com/search?mode=login",
        "https://x.com/user/login",
        "https://x.com/i/loginhelp",
        "https://example.com/i/jf/onboarding/web?mode=login",
      )
    for (url in urls) assertFalse(url, isLoginUrl(url))
  }

  @Test
  fun `x_com_home_はログインURLではない`() {
    assertFalse(isLoginUrl("https://x.com/home"))
  }

  @Test
  fun `空文字列はログインURLではない`() {
    assertFalse(isLoginUrl(""))
  }

  @Test
  fun `x_com_loginを含まないURLはログインURLではない`() {
    assertFalse(isLoginUrl("https://x.com/i/lists/123"))
  }

  @Test
  fun `ログイン文字列を部分的に含む外部URLはログインURLではない`() {
    assertFalse(isLoginUrl("https://example.com/login"))
  }
}