package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** isInternalUrl / isLoginUrl が偽装 URL（前方一致・userinfo 等）を弾くことを固定する。 */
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
  fun `x_comとtwitter_comの完全一致はパスやクエリやポート付きでも内部URLである`() {
    assertTrue(isInternalUrl("https://x.com"))
    assertTrue(isInternalUrl("https://x.com/home?a=1#b"))
    assertTrue(isInternalUrl("https://twitter.com/i/lists/1"))
    assertTrue(isInternalUrl("https://x.com:443/home"))
  }

  @Test
  fun `x_comやtwitter_comのサブドメインは内部URLではなく外部ブラウザで開く`() {
    assertFalse(isInternalUrl("https://help.x.com/"))
    assertFalse(isInternalUrl("https://pro.x.com/"))
    assertFalse(isInternalUrl("https://api.x.com/2/a"))
    assertFalse(isInternalUrl("https://mobile.x.com/home"))
    assertFalse(isInternalUrl("https://api.twitter.com/1.1/a"))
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
}