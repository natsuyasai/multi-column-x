package com.natsuyasai.multicolumnx.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** 別のプロファイル・ホストへ Cookie を書き直すときの、Set-Cookie 形式の組み立て。 */
class CookieTransferTest {
  private fun attributes(setCookie: String): List<String> = setCookie.split(";").drop(1).map { it.trim() }

  @Test
  fun `属性付きのCookieは属性を保って転記される`() {
    val source = "auth_token=abc; domain=.x.com; path=/; expires=Wed, 01 Dec 2027 00:00:00 GMT; secure; httponly; samesite=none"

    val result = cookieForHost(source, "x.com")

    assertEquals("auth_token=abc", result.substringBefore(";"))
    assertEquals(
      listOf("Domain=.x.com", "path=/", "expires=Wed, 01 Dec 2027 00:00:00 GMT", "secure", "httponly", "samesite=none"),
      attributes(result),
    )
  }

  @Test
  fun `転記先のホストに合わせてDomainを置き換える`() {
    val result = cookieForHost("twid=u%3D1; domain=.x.com; path=/; secure", "twitter.com")
    assertEquals(listOf("Domain=.twitter.com", "path=/", "secure"), attributes(result))
  }

  @Test
  fun `ホスト限定のCookieにはDomainを付けない`() {
    assertEquals(listOf("path=/", "secure"), attributes(cookieForHost("lang=ja; domain=x.com; path=/; secure", "x.com")))
    assertEquals(listOf("path=/", "secure"), attributes(cookieForHost("lang=ja; path=/; secure", "x.com")))
  }

  @Test
  fun `属性の無い認証CookieはDomainとSecureとHttpOnlyと期限を補う`() {
    val result = attributes(cookieForHost("auth_token=abc", "x.com"))
    assertEquals(listOf("Domain=.x.com", "Path=/", "Secure", "HttpOnly", "Max-Age=31536000"), result)
  }

  @Test
  fun `ページのJSが読むct0にはHttpOnlyを付けない`() {
    val result = attributes(cookieForHost("ct0=abc", "x.com"))
    assertFalse(result.contains("HttpOnly"))
    assertTrue(result.contains("Secure"))
    assertTrue(result.contains("Max-Age=31536000"))
  }

  @Test
  fun `セッション限りのCookieに期限を足さない`() {
    val result = attributes(cookieForHost("_twitter_sess=abc", "x.com"))
    assertTrue(result.contains("HttpOnly"))
    assertFalse(result.any { it.startsWith("Max-Age") })
  }

  @Test
  fun `__Host-で始まるCookieにはDomainを付けない`() {
    assertEquals(listOf("Path=/", "Secure"), attributes(cookieForHost("__Host-a=1", "x.com")))
  }

  @Test
  fun `値に等号を含むCookieの値を壊さない`() {
    assertEquals("personalization_id=\"v1_a==\"", cookieForHost("personalization_id=\"v1_a==\"", "x.com").substringBefore(";"))
  }

  @Test
  fun `Cookieを書く処理はすべて属性を補う関数を通す`() {
    val direct =
      File("src/main/java/com/natsuyasai/multicolumnx")
        .walkTopDown()
        .filter { it.extension == "kt" && it.name != "CookieTransfer.kt" && !it.path.contains("generated") }
        .filter { it.readText().contains(".setCookie(") }
        .map { it.name }
        .toList()
    assertEquals(emptyList<String>(), direct)
  }
}