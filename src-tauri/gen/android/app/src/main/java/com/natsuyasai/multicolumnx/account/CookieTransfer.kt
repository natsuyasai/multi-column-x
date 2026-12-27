package com.natsuyasai.multicolumnx.account

import android.webkit.CookieManager
import androidx.webkit.CookieManagerCompat
import androidx.webkit.WebViewFeature

// X の Cookie のうち、ページの JS から読めないもの。ct0（CSRF トークン）はページの JS が読むため含めない。
private val HTTP_ONLY_COOKIES = setOf("auth_token", "auth_multi", "kdt", "att", "_twitter_sess", "__cf_bm")

// X が長い期限を付けるもの。ほかは期限を足さず、セッション限りのままにする。
private val PERSISTENT_COOKIES = setOf("auth_token", "auth_multi", "ct0", "twid", "kdt", "guest_id")
private const val PERSISTENT_MAX_AGE_SECONDS = 365 * 24 * 60 * 60

private val X_HOSTS = listOf("x.com", "twitter.com")

/**
 * x.com の Cookie を読む。端末が対応していれば属性付きの Set-Cookie 形式で、
 * 非対応なら（CookieManager.getCookie は名前と値しか返さないため）"name=value" で返す。
 */
fun readXCookies(cookieManager: CookieManager): List<String> {
  val url = "https://x.com"
  return if (WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)) {
    CookieManagerCompat.getCookieInfo(cookieManager, url)
  } else {
    parseCookieString(cookieManager.getCookie(url) ?: "")
  }
}

/** [cookies]（Set-Cookie 形式か "name=value"）を x.com と twitter.com へ書く。flush は呼び出し側で行う。 */
fun writeXCookies(
  cookieManager: CookieManager,
  cookies: List<String>,
) {
  for (cookie in cookies) {
    for (host in X_HOSTS) cookieManager.setCookie("https://$host", cookieForHost(cookie, host))
  }
}

/**
 * [source] を [host] へ書くための Set-Cookie 形式にする。
 * 属性付きなら Domain だけを [host] に合わせ、ほかの属性は保つ。Domain がホスト限定（先頭が "." でない）なら付けない。
 * "name=value" だけなら、X の Cookie として必要な属性を補う（補わないと api.x.com へ送られず、
 * auth_token がページの JS から読める）。
 */
fun cookieForHost(
  source: String,
  host: String,
): String {
  val parts = source.split(";").map { it.trim() }
  val pair = parts.first()
  val attributes =
    if (parts.size > 1) keptAttributes(parts.drop(1), host) else defaultAttributes(pair.substringBefore("="), host)
  return (listOf(pair) + attributes).joinToString("; ")
}

private fun keptAttributes(
  attributes: List<String>,
  host: String,
): List<String> =
  attributes.filter { it.isNotEmpty() }.mapNotNull { attribute ->
    when {
      !attribute.substringBefore("=").equals("domain", ignoreCase = true) -> attribute
      attribute.substringAfter("=").startsWith(".") -> "Domain=.$host"
      else -> null
    }
  }

private fun defaultAttributes(
  name: String,
  host: String,
): List<String> =
  listOfNotNull(
    // __Host- の Cookie は Domain を付けると拒否される
    "Domain=.$host".takeUnless { name.startsWith("__Host-") },
    "Path=/",
    "Secure",
    "HttpOnly".takeIf { name in HTTP_ONLY_COOKIES },
    "Max-Age=$PERSISTENT_MAX_AGE_SECONDS".takeIf { name in PERSISTENT_COOKIES },
  )