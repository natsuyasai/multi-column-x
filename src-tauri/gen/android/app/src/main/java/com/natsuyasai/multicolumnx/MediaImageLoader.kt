package com.natsuyasai.multicolumnx

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

private const val MAX_IMAGE_BYTES = 30L * 1024 * 1024
private const val TIMEOUT_MS = 15_000
private const val LOADER_THREADS = 2

/** 縮小後の長辺（端数は切り上げ）が maxDimension 以下になる最小の 2 のべき乗の縮小率。 */
fun mediaSampleSize(
  width: Int,
  height: Int,
  maxDimension: Int,
): Int {
  val longest = maxOf(width, height)
  var sample = 1
  while ((longest + sample - 1) / sample > maxDimension.coerceAtLeast(1)) sample *= 2
  return sample
}

/**
 * 拡大表示の画像を読み込む。閲覧の跡を残さないよう、ディスクには書かず、キャッシュ・Cookie・独自のヘッダも使わない。
 * URL は呼び出し側で検証済みのものだけを渡す。結果は main スレッドへ返す。
 */
class MediaImageLoader(
  private val maxDimension: Int,
) {
  private val executor = Executors.newFixedThreadPool(LOADER_THREADS)
  private val mainHandler = Handler(Looper.getMainLooper())

  /** 打ち切りのたびに進める世代。古い世代の読み込みは結果を返さない。 */
  @Volatile
  private var generation = 0

  /** url の画像を読み込む。読めなければ null を返す。main スレッドから呼ぶ。 */
  fun load(
    url: String,
    onResult: (Bitmap?) -> Unit,
  ) {
    val requested = generation
    executor.execute {
      if (requested != generation) return@execute
      val bitmap = fetch(url) { requested != generation }
      mainHandler.post { if (requested == generation) onResult(bitmap) }
    }
  }

  /** 読み込み中のものを打ち切る。main スレッドから呼ぶ。 */
  fun cancel() {
    generation++
  }

  private fun fetch(
    url: String,
    isCancelled: () -> Boolean,
  ): Bitmap? =
    try {
      download(url, isCancelled)?.let { decode(it) }
    } catch (e: Exception) {
      null
    } catch (e: OutOfMemoryError) {
      null
    }

  private fun download(
    url: String,
    isCancelled: () -> Boolean,
  ): ByteArray? {
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = TIMEOUT_MS
    connection.readTimeout = TIMEOUT_MS
    try {
      if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
      val bytes = ByteArrayOutputStream()
      val complete =
        connection.inputStream.use { copyWithLimit(cancellable(it, isCancelled), bytes, MAX_IMAGE_BYTES) }
      return if (complete) bytes.toByteArray() else null
    } finally {
      connection.disconnect()
    }
  }

  private fun cancellable(
    input: InputStream,
    isCancelled: () -> Boolean,
  ): InputStream =
    object : FilterInputStream(input) {
      override fun read(
        buffer: ByteArray,
        offset: Int,
        length: Int,
      ): Int {
        if (isCancelled()) throw IOException("cancelled")
        return super.read(buffer, offset, length)
      }
    }

  private fun decode(bytes: ByteArray): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val options =
      BitmapFactory.Options().apply { inSampleSize = mediaSampleSize(bounds.outWidth, bounds.outHeight, maxDimension) }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  }
}