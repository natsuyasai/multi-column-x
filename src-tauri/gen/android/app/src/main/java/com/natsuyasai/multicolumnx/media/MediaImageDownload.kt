package com.natsuyasai.multicolumnx.media

import com.natsuyasai.multicolumnx.backup.copyWithLimit
import java.io.ByteArrayOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection

/**
 * 接続から画像のバイト列を読む。応答が 200 でない場合、Content-Length が maxBytes を超える場合、
 * 本体が maxBytes を超える場合は null。読んでいる途中で取り消されるか、全体の期限（now が deadline を
 * 超える）に達したら [IOException] を投げる。呼び出し側が接続を閉じる。
 */
fun downloadLimited(
  connection: HttpURLConnection,
  maxBytes: Long,
  deadline: Long,
  now: () -> Long,
  isCancelled: () -> Boolean,
): ByteArray? {
  if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
  // 長さが分かるときは、読み始める前に断る
  if (connection.contentLengthLong > maxBytes) return null
  val bytes = ByteArrayOutputStream()
  val complete =
    connection.inputStream.use { copyWithLimit(guarded(it, deadline, now, isCancelled), bytes, maxBytes) }
  return if (complete) bytes.toByteArray() else null
}

private fun guarded(
  input: InputStream,
  deadline: Long,
  now: () -> Long,
  isCancelled: () -> Boolean,
): InputStream =
  object : FilterInputStream(input) {
    override fun read(
      buffer: ByteArray,
      offset: Int,
      length: Int,
    ): Int {
      if (isCancelled()) throw IOException("cancelled")
      if (now() > deadline) throw IOException("deadline exceeded")
      return super.read(buffer, offset, length)
    }
  }