package com.natsuyasai.multicolumnx.media

import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.string
import io.kotest.property.forAll
import kotlinx.coroutines.runBlocking
import org.junit.Test
import java.net.URI

/**
 * 拡大表示で読み込んでよい URL の判定に対するプロパティベーステスト。
 * 許可されたものは、指定の配信ホストだけを指し、ユーザー情報もポートも持たないことを確認する。
 */
class MediaLayerUrlsPropertyTest {
  private val parts =
    listOf(
      "https",
      "http",
      "://",
      ":",
      "/",
      "//",
      "@",
      "\\",
      "?",
      "#",
      ".",
      "%2F",
      "pbs.twimg.com",
      "video.twimg.com",
      "example.com",
      "443",
      "media",
      "a",
      " ",
    )

  /** URL に使う部品を並べた、許可の境界に近い文字列。 */
  private val urlLikeArb: Arb<String> =
    arbitrary {
      val prefix = Arb.element("https://", "https://pbs.twimg.com", "https://video.twimg.com", "").bind()
      prefix + Arb.list(Arb.element(parts), 0..6).bind().joinToString("")
    }

  private fun pointsOnlyTo(
    url: String,
    host: String,
  ): Boolean {
    val uri = URI(url)
    return uri.scheme == "https" && uri.host == host && uri.userInfo == null && uri.port == -1
  }

  @Test
  fun `部品を並べた文字列で許可されるのは配信ホストだけを指すurlである`() {
    runBlocking {
      forAll(2000, urlLikeArb) { url ->
        (!isAllowedMediaImageUrl(url) || pointsOnlyTo(url, "pbs.twimg.com")) &&
          (!isAllowedMediaVideoUrl(url) || pointsOnlyTo(url, "video.twimg.com"))
      }
    }
  }

  @Test
  fun `任意の文字列でも例外を出さず許可されるのは配信ホストだけを指すurlである`() {
    runBlocking {
      forAll(1000, Arb.string(0..60)) { text ->
        val url = "https://$text"
        (!isAllowedMediaImageUrl(url) || pointsOnlyTo(url, "pbs.twimg.com")) &&
          !isAllowedMediaImageUrl(text.removePrefix("https://pbs.twimg.com"))
      }
    }
  }
}