package com.natsuyasai.multicolumnx.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/** 1 枚の画像として読み込むバイト数の上限（X の画像の大きさに対して十分に大きい値）。 */
const val MAX_IMAGE_BYTES = 16L * 1024 * 1024

/** 読み込む画像の元の画素数の上限。これを超える画像は読まない。 */
const val MAX_SOURCE_PIXELS = 64_000_000L

/** 読み込んだ後の画素数の上限。縮小して収める。 */
const val MAX_DECODED_PIXELS = 12_000_000L

/** 1 枚の読み込み（接続から読み終えるまで）にかけてよい時間の上限（ms）。 */
const val IMAGE_TOTAL_TIMEOUT_MS = 30_000L

private const val TIMEOUT_MS = 15_000
private const val LOADER_THREADS = 2

/** 縮小後の長辺（端数は切り上げ）が maxDimension 以下で、画素数が maxPixels 以下になる最小の 2 のべき乗の縮小率。 */
fun mediaSampleSize(
  width: Int,
  height: Int,
  maxDimension: Int,
  maxPixels: Long = MAX_DECODED_PIXELS,
): Int {
  val longest = maxOf(width, height)
  var sample = 1
  while (exceedsLimits(width, height, longest, sample, maxDimension, maxPixels)) sample *= 2
  return sample
}

private fun exceedsLimits(
  width: Int,
  height: Int,
  longest: Int,
  sample: Int,
  maxDimension: Int,
  maxPixels: Long,
): Boolean {
  val scaledWidth = (width.coerceAtLeast(0) + sample - 1) / sample
  val scaledHeight = (height.coerceAtLeast(0) + sample - 1) / sample
  return (longest + sample - 1) / sample > maxDimension.coerceAtLeast(1) ||
    scaledWidth.toLong() * scaledHeight > maxPixels
}

/** 読み込んでよい大きさの画像か。大きさが分からない画像と、画素数が極端に多い画像は読まない。 */
fun isDecodableImageSize(
  width: Int,
  height: Int,
): Boolean = width > 0 && height > 0 && width.toLong() * height <= MAX_SOURCE_PIXELS

private fun decodeLimited(
  bytes: ByteArray,
  maxDimension: Int,
): Bitmap? {
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
  if (!isDecodableImageSize(bounds.outWidth, bounds.outHeight)) return null
  val options =
    BitmapFactory.Options().apply { inSampleSize = mediaSampleSize(bounds.outWidth, bounds.outHeight, maxDimension) }
  return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

/**
 * 拡大表示の画像を読み込む。閲覧の跡を残さないよう、ディスクには書かず、キャッシュ・Cookie・独自のヘッダも使わない。
 * URL は呼び出し側で検証済みのものだけを渡す。結果は main スレッドへ返す。
 *
 * 読み込み中の接続は [cancel] と [shutdown] で切り、1 枚ごとの全体の期限（[totalTimeoutMs]）でも切る。
 * 接続を切る処理は main スレッドから離れた専用のスレッドで行う（ネットワークの処理を main に置かない）。
 */
class MediaImageLoader(
  private val maxDimension: Int,
  private val openConnection: (String) -> HttpURLConnection = { URL(it).openConnection() as HttpURLConnection },
  private val decode: (ByteArray, Int) -> Bitmap? = ::decodeLimited,
  deliver: ((Runnable) -> Unit)? = null,
  private val clock: () -> Long = { SystemClock.uptimeMillis() },
  private val totalTimeoutMs: Long = IMAGE_TOTAL_TIMEOUT_MS,
) {
  private val executor = Executors.newFixedThreadPool(LOADER_THREADS) { Thread(it).apply { isDaemon = true } }
  private val watchdog = Executors.newSingleThreadScheduledExecutor { Thread(it).apply { isDaemon = true } }
  private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
  private val deliver: (Runnable) -> Unit = deliver ?: { mainHandler.post(it) }
  private val active = HashSet<HttpURLConnection>()

  /** 打ち切りのたびに進める世代。古い世代の読み込みは結果を返さない。 */
  @Volatile
  private var generation = 0

  @Volatile
  private var closed = false

  /** url の画像を読み込む。読めなければ null を返す。main スレッドから呼ぶ。 */
  fun load(
    url: String,
    onResult: (Bitmap?) -> Unit,
  ) {
    if (closed) return
    val requested = generation
    try {
      executor.execute {
        if (requested != generation) return@execute
        val bitmap = fetch(url) { requested != generation }
        deliver(Runnable { if (requested == generation && !closed) onResult(bitmap) })
      }
    } catch (e: RejectedExecutionException) {
      // 止めた後の要求は何もしない
    }
  }

  /** 読み込み中のものを打ち切り、接続を切る。main スレッドから呼ぶ。 */
  fun cancel() {
    generation++
    abortConnections()
  }

  /** 読み込みを止め、スレッドを終える。以後の要求は無視する。main スレッドから呼ぶ。 */
  fun shutdown() {
    closed = true
    generation++
    abortConnections()
    executor.shutdownNow()
    watchdog.shutdown()
  }

  private fun abortConnections() {
    try {
      watchdog.execute { synchronized(active) { active.toList() }.forEach { disconnectQuietly(it) } }
    } catch (e: RejectedExecutionException) {
      // 止めた後は、読み込み側が自分で接続を閉じる
    }
  }

  private fun disconnectQuietly(connection: HttpURLConnection) {
    try {
      connection.disconnect()
    } catch (e: RuntimeException) {
      // 切れなかった接続は、読み込み側の期限で終わる
    }
  }

  private fun fetch(
    url: String,
    isCancelled: () -> Boolean,
  ): Bitmap? =
    try {
      download(url, isCancelled)?.let { decode(it, maxDimension) }
    } catch (e: Exception) {
      null
    } catch (e: OutOfMemoryError) {
      null
    }

  private fun download(
    url: String,
    isCancelled: () -> Boolean,
  ): ByteArray? {
    val connection = openConnection(url)
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = TIMEOUT_MS
    connection.readTimeout = TIMEOUT_MS
    synchronized(active) { active.add(connection) }
    val deadline = clock() + totalTimeoutMs
    val timeout = scheduleDisconnect(connection)
    try {
      return downloadLimited(connection, MAX_IMAGE_BYTES, deadline, clock, isCancelled)
    } finally {
      timeout?.cancel(false)
      synchronized(active) { active.remove(connection) }
      disconnectQuietly(connection)
    }
  }

  /** 全体の期限が来たら、読み込みが止まっていても接続を切る。 */
  private fun scheduleDisconnect(connection: HttpURLConnection): ScheduledFuture<*>? =
    try {
      watchdog.schedule({ disconnectQuietly(connection) }, totalTimeoutMs, TimeUnit.MILLISECONDS)
    } catch (e: RejectedExecutionException) {
      null
    }
}