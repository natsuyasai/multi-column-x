package com.natsuyasai.multicolumnx.util

import com.natsuyasai.multicolumnx.bridge.isXOrTwitterHost
import java.util.Locale

/** URL を scheme / host / path / query に分解した結果（URL 偽装の判定専用の最小限の構造）。 */
private class ParsedUrl(
  val scheme: String,
  val host: String,
  val path: String,
  val query: String,
)

// scheme://authority の authority は、Chromium と同じく / \ ? # のいずれかで終わる。
// （"https://evil.example\@x.com/" を userinfo 付きの x.com と誤解しないため、\ も区切りに含める）
private val URL_PATTERN = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://([^/\\\\?#]*)([^?#]*)(?:\\?([^#]*))?")
private val HOST_PATTERN = Regex("^[a-z0-9.-]+$")

/**
 * 前方一致では "https://x.com.evil.example/" や "https://x.com@evil.example/" を誤って
 * 許可するため、authority を取り出して host を厳密に判定する。
 * userinfo（@）を含む URL・解析できない URL は null（呼び出し側は外部扱いにする）。
 */
private fun parseUrl(url: String): ParsedUrl? {
  val m = URL_PATTERN.find(url) ?: return null
  val authority = m.groupValues[2]
  if (authority.contains('@')) return null
  // ポート（:443）を除く。IPv6 リテラルは対象外（host パターンに合わず null になる）。
  val host = authority.substringBefore(':').lowercase(Locale.ROOT)
  if (!HOST_PATTERN.matches(host)) return null
  return ParsedUrl(m.groupValues[1].lowercase(Locale.ROOT), host, m.groupValues[3], m.groupValues[4])
}

/**
 * カラム / ポップアップの WebView 内でそのまま開いてよい URL かどうか。
 * https の x.com / twitter.com（host 完全一致。サブドメインは外部ブラウザで開く）、
 * localhost（host 完全一致）、about: / blob: のみ。
 */
fun isInternalUrl(url: String): Boolean {
  if (url.startsWith("about:") || url.startsWith("blob:")) return true
  val parsed = parseUrl(url) ?: return false
  return when (parsed.scheme) {
    "https" -> parsed.host in INTERNAL_HTTPS_HOSTS
    "http" -> parsed.host == "localhost"
    else -> false
  }
}

private val INTERNAL_HTTPS_HOSTS = setOf("x.com", "twitter.com")

/**
 * x.com / twitter.com のログイン画面 URL かどうかを判定する。
 * Cookie が利用できない状態でロードされたときのリカバリ判定に使う。
 * 別ホストのパスやクエリに "x.com/login" を含めただけの URL は対象外。
 *
 * X はログイン画面のパスを変えることがある（/i/flow/login → /i/jf/onboarding/web?mode=login）。
 * パスを列挙せず、X の内部ページ（/i/ 配下）のうちログインの目印を持つものを対象にする。
 */
fun isLoginUrl(url: String): Boolean {
  val parsed = parseUrl(url) ?: return false
  if (parsed.scheme != "https" || !isXOrTwitterHost(parsed.host)) return false
  val path = parsed.path.trimEnd('/')
  return path == "/login" || (path.startsWith("/i/") && hasLoginMark(path, parsed.query))
}

private fun hasLoginMark(
  path: String,
  query: String,
): Boolean =
  path.endsWith("/login") ||
    query.split('&').any { it == "mode=login" || it.startsWith("redirect_after_login=") }

/** x.com / twitter.com のトップページ（/）の URL か。 */
fun isXTopUrl(url: String): Boolean = isXSiteUrl(url) && xPathOf(url) == ""

/** x.com / twitter.com のホーム（/home）の URL か。 */
fun isXHomeUrl(url: String): Boolean = isXSiteUrl(url) && xPathOf(url) == "/home"

private fun xPathOf(url: String): String? = parseUrl(url)?.path?.trimEnd('/')

/**
 * コンポーズ新規作成ページ（https://x.com/compose/post）を表示中かどうかを判定する。
 * クエリ・ハッシュの差異は無視し、origin と pathname の一致のみを見る。
 */
fun isComposePostUrl(url: String?): Boolean {
  if (url == null) return false
  val prefix = "https://x.com/compose/post"
  if (!url.startsWith(prefix)) return false
  val rest = url.substring(prefix.length)
  return rest.isEmpty() || rest.startsWith("?") || rest.startsWith("#")
}

private val OPENABLE_EXTERNALLY_PATTERN = Regex("^(https?://|mailto:|tel:)", RegexOption.IGNORE_CASE)

/**
 * 端末の他のアプリ（ブラウザ・メール・電話）へ渡してよい URL か。デスクトップで許可するスキームと同じ。
 * intent: などを渡すと、ページから他のアプリの画面を直接開けてしまう。
 */
fun isOpenableExternally(url: String): Boolean = OPENABLE_EXTERNALLY_PATTERN.containsMatchIn(url)

private val WEB_URL_PATTERN = Regex("^https?://", RegexOption.IGNORE_CASE)

/** http / https の URL か。 */
fun isWebUrl(url: String): Boolean = WEB_URL_PATTERN.containsMatchIn(url)

/** https の x.com / twitter.com（サブドメインを含む）の URL か。 */
fun isXSiteUrl(url: String): Boolean {
  val parsed = parseUrl(url) ?: return false
  return parsed.scheme == "https" && isXOrTwitterHost(parsed.host)
}