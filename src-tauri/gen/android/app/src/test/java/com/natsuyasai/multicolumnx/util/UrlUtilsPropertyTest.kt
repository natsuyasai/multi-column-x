package com.natsuyasai.multicolumnx.util

import io.kotest.property.Arb
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.string
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test

/**
 * UrlUtils（isLoginUrl / isInternalUrl）の純粋ロジックに対するプロパティベーステスト。
 * kotest-property の forAll を JUnit4 の @Test 内から runBlocking 経由で実行する。
 * （forAll は PropertyContext を返すため、@Test メソッドは void になるようブロック本体で破棄する）
 */
class UrlUtilsPropertyTest {
  private val loginMarkers =
    listOf("x.com/login", "x.com/i/flow/login", "twitter.com/login")

  @Test
  fun `ログインパスはXホストのクエリやハッシュを付けてもログインURL判定がtrueのまま`() {
    runBlocking {
      forAll(Arb.string().map { it.filter { c -> c != '#' } }, Arb.element(loginMarkers)) { suf, marker ->
        isLoginUrl("https://$marker?$suf")
      }
    }
  }

  @Test
  fun `外部ドメインで始まるURLはどんな後続文字列でも内部URLではない`() {
    runBlocking {
      forAll(Arb.string()) { suffix ->
        !isInternalUrl("https://evil.example/$suffix")
      }
    }
  }

  @Test
  fun `許可ホストのURLはパス以降がどんな文字列でも内部URLである`() {
    val origins = listOf("https://x.com", "https://twitter.com", "http://localhost:1420")
    runBlocking {
      forAll(Arb.string().map { it.filter { c -> c.isLetterOrDigit() } }, Arb.element(origins)) { suffix, origin ->
        isInternalUrl("$origin/$suffix")
      }
    }
  }

  @Test
  fun `x_comのサブドメインはパス以降がどんな文字列でも内部URLではない`() {
    val subdomains = listOf("https://help.x.com", "https://pro.x.com", "https://mobile.twitter.com")
    runBlocking {
      forAll(Arb.string().map { it.filter { c -> c.isLetterOrDigit() } }, Arb.element(subdomains)) { suffix, origin ->
        !isInternalUrl("$origin/$suffix")
      }
    }
  }

  @Test
  fun `許可ホスト名の後ろに任意の文字列を連結しても区切りが無ければ内部URLではない`() {
    val hosts = listOf("https://x.com", "https://twitter.com", "http://localhost")
    runBlocking {
      forAll(Arb.string().map { it.filter { c -> c.isLetterOrDigit() }.ifEmpty { "a" } }, Arb.element(hosts)) { suffix, host ->
        !isInternalUrl("$host$suffix/")
      }
    }
  }
}