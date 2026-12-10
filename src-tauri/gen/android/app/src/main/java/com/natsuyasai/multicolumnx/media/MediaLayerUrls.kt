package com.natsuyasai.multicolumnx.media

import java.net.URI
import java.net.URISyntaxException

private const val IMAGE_HOST = "pbs.twimg.com"
private const val VIDEO_HOST = "video.twimg.com"
private const val MAX_URL_LENGTH = 2048
private val PRINTABLE_ASCII = 0x21..0x7e

/** 拡大表示で画像（サムネイル・高解像度画像）として読み込んでよい URL か。 */
fun isAllowedMediaImageUrl(url: String): Boolean = isAllowedMediaUrl(url, IMAGE_HOST)

/** 拡大表示で動画（動画と GIF の再生用データ）として読み込んでよい URL か。 */
fun isAllowedMediaVideoUrl(url: String): Boolean = isAllowedMediaUrl(url, VIDEO_HOST)

/**
 * 動画の読み込みに付けるヘッダ。MediaPlayer に別のドメインへのリダイレクトを辿らせない
 * （許可したホストの URL がほかのホストへ転送されても、そこへは取りに行かない）。
 * 端末の MediaPlayer が解釈しない場合は効かないが、害はない。
 */
val MEDIA_VIDEO_REQUEST_HEADERS: Map<String, String> = mapOf("android-allow-cross-domain-redirect" to "0")

/**
 * https で、権限部分が指定ホストだけ（ポート・ユーザー情報・大文字・サブドメインなし）の URL か。
 * 解釈の揺れる文字（空白・制御文字・非 ASCII・バックスラッシュ）を含むものは読まずに拒否する。
 */
private fun isAllowedMediaUrl(
  url: String,
  host: String,
): Boolean {
  if (url.length > MAX_URL_LENGTH) return false
  if (url.any { it.code !in PRINTABLE_ASCII || it == '\\' }) return false
  val uri =
    try {
      URI(url)
    } catch (e: URISyntaxException) {
      return false
    }
  return uri.scheme == "https" && uri.rawAuthority == host
}