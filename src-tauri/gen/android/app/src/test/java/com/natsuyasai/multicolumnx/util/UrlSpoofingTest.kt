package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** isInternalUrl / isLoginUrl / isExternalOpenableUrl が偽装 URL（前方一致・userinfo 等）を弾くことを固定する。 */
class UrlSpoofingTest {
  @Test
  fun `x_comで始まる別ドメインは内部URLではない`() {
    assertFalse(isInternalUrl("https://x.com.evil.example/"))
    assertFalse(isInternalUrl("https://twitter.com.evil.example/home"))
  }

  @Test
  fun `userinfoでx_comを装った別ホストは内部URLではない`() {
    assertFalse(isInternalUrl("https://x.com@evil.example/"))
    assertFalse(isInternalUrl("https://x.com:pw@evil.example/"))
  }

  @Test
  fun `バックスラッシュで区切ってx_comを装った別ホストは内部URLではない`() {
    assertFalse(isInternalUrl("https://evil.example\\@x.com/"))
  }

  @Test
  fun `localhostで始まる別ドメインは内部URLではない`() {
    assertFalse(isInternalUrl("http://localhost.evil.example/"))
    assertFalse(isInternalUrl("http://localhost@evil.example/"))
  }

  @Test
  fun `x_comのサブドメインは内部URLである`() {
    assertTrue(isInternalUrl("https://mobile.x.com/home"))
    assertTrue(isInternalUrl("https://api.twitter.com/1.1/a"))
  }

  @Test
  fun `x_comのhttpやホスト名の大文字ポート付きの扱い`() {
    assertFalse(isInternalUrl("http://x.com/"))
    assertTrue(isInternalUrl("https://X.COM:443/home"))
  }

  @Test
  fun `x_comを含むだけの別ホストやnotx_comは内部URLではない`() {
    assertFalse(isInternalUrl("https://notx.com/"))
    assertFalse(isInternalUrl("https://evil.example/x.com"))
  }

  @Test
  fun `パスにx_comのloginを含む別ホストはログインURLではない`() {
    assertFalse(isLoginUrl("https://evil.example/x.com/login"))
    assertFalse(isLoginUrl("https://x.com.evil.example/login"))
    assertFalse(isLoginUrl("https://evil.example/?u=twitter.com/login"))
  }

  @Test
  fun `クエリ付きや末尾スラッシュ付きのログインURLはログインURLである`() {
    assertTrue(isLoginUrl("https://x.com/login?redirect=1"))
    assertTrue(isLoginUrl("https://x.com/i/flow/login/"))
    assertTrue(isLoginUrl("https://mobile.twitter.com/login"))
  }

  @Test
  fun `外部ブラウザで開けるのはhttpとhttpsとmailtoとtelだけ`() {
    assertTrue(isExternalOpenableUrl("https://example.com/"))
    assertTrue(isExternalOpenableUrl("HTTP://example.com/"))
    assertTrue(isExternalOpenableUrl("mailto:a@example.com"))
    assertTrue(isExternalOpenableUrl("tel:+8100000000"))
  }

  @Test
  fun `危険なスキームは外部ブラウザで開けない`() {
    assertFalse(isExternalOpenableUrl("intent://scan/#Intent;scheme=zxing;end"))
    assertFalse(isExternalOpenableUrl("file:///sdcard/a.html"))
    assertFalse(isExternalOpenableUrl("content://media/external/file/1"))
    assertFalse(isExternalOpenableUrl("javascript:alert(1)"))
    assertFalse(isExternalOpenableUrl("market://details?id=a"))
    assertFalse(isExternalOpenableUrl("example.com"))
    assertFalse(isExternalOpenableUrl(""))
  }
}
