package com.natsuyasai.multicolumnx.util

import com.natsuyasai.multicolumnx.bridge.isXOrTwitterHost
import java.util.Locale

/** URL を scheme / host / path に分解した結果（URL 偽装の判定専用の最小限の構造）。 */
private class ParsedUrl(
  val scheme: String,
  val host: String,
  val path: String,
)

// scheme://authority の authority は、Chromium と同じく / \ ? # のいずれかで終わる。
// （"https://evil.example\@x.com/" を userinfo 付きの x.com と誤解しないため、\ も区切りに含める）
private val URL_PATTERN = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*)://([^/\\\\?#]*)([^?#]*)")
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
  return ParsedUrl(m.groupValues[1].lowercase(Locale.ROOT), host, m.groupValues[3])
}

/**
 * カラム / ポップアップの WebView 内でそのまま開いてよい URL かどうか。
 * https の x.com / twitter.com（サブドメイン含む）、localhost（host 完全一致）、about: / blob: のみ。
 */
fun isInternalUrl(url: String): Boolean {
  if (url.startsWith("about:") || url.startsWith("blob:")) return true
  val parsed = parseUrl(url) ?: return false
  return when (parsed.scheme) {
    "https" -> isXOrTwitterHost(parsed.host)
    "http" -> parsed.host == "localhost"
    else -> false
  }
}

private val LOGIN_PATHS = setOf("/login", "/i/flow/login")

/**
 * x.com / twitter.com のログイン画面 URL かどうかを判定する。
 * Cookie が利用できない状態でロードされたときのリカバリ判定に使う。
 * 別ホストのパスやクエリに "x.com/login" を含めただけの URL は対象外。
 */
fun isLoginUrl(url: String): Boolean {
  val parsed = parseUrl(url) ?: return false
  if (parsed.scheme != "https" || !isXOrTwitterHost(parsed.host)) return false
  return parsed.path.trimEnd('/') in LOGIN_PATHS
}

/**
 * システムの外部アプリ（ACTION_VIEW）へ渡してよい URL かどうか。
 * デスクトップ（external_link.rs）と同じく http / https / mailto / tel のみ許可する。
 * intent: / file: / content: / market: などは別アプリの起動やローカルファイル参照に使われるため拒否する。
 */
fun isExternalOpenableUrl(url: String): Boolean {
  val scheme = url.trim().substringBefore(':', "").lowercase(Locale.ROOT)
  return scheme in EXTERNAL_OPENABLE_SCHEMES
}

private val EXTERNAL_OPENABLE_SCHEMES = setOf("http", "https", "mailto", "tel")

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
