package com.natsuyasai.multicolumnx.media

import android.graphics.Bitmap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/** 拡大表示の画像の読み込み（縮小率・大きさの上限・接続の打ち切り）の単体テスト。 */
class MediaImageLoaderTest {
  @Test
  fun `長辺が上限以下なら縮小しない`() {
    assertEquals(1, mediaSampleSize(1200, 800, 4096))
    assertEquals(1, mediaSampleSize(4096, 100, 4096))
  }

  @Test
  fun `長辺が上限を超えたら上限以下になる最小の2のべき乗で縮小する`() {
    assertEquals(2, mediaSampleSize(4097, 100, 4096))
    assertEquals(2, mediaSampleSize(8192, 100, 4096))
    assertEquals(4, mediaSampleSize(8193, 100, 4096))
    assertEquals(4, mediaSampleSize(8194, 100, 4096))
    assertEquals(8, mediaSampleSize(100, 30_000, 4096))
  }

  @Test
  fun `大きさが分からない画像と上限が無い場合でも1以上を返す`() {
    assertEquals(1, mediaSampleSize(-1, -1, 4096))
    assertEquals(1, mediaSampleSize(0, 0, 0))
    assertEquals(128, mediaSampleSize(100, 100, 0))
  }

  @Test
  fun `画素数が上限を超える画像は長辺が収まっていても縮小する`() {
    assertEquals(1, mediaSampleSize(4000, 3000, 4096))
    assertEquals(2, mediaSampleSize(4096, 3000, 4096))
    assertEquals(2, mediaSampleSize(4096, 4096, 4096))
    assertEquals(4, mediaSampleSize(10_000, 5000, 16_384))
  }

  @Test
  fun `縮小後の画素数は上限以下になり縮小率は最小である`() {
    for ((width, height) in listOf(4096 to 4096, 6000 to 6000, 8000 to 8000, 30_000 to 2000, 1 to 8000)) {
      val sample = mediaSampleSize(width, height, 8192)
      val pixels = ((width + sample - 1) / sample).toLong() * ((height + sample - 1) / sample)

      assertTrue("$width x $height", pixels <= MAX_DECODED_PIXELS)
      if (sample > 1) {
        val half = sample / 2
        val halfPixels = ((width + half - 1) / half).toLong() * ((height + half - 1) / half)
        assertTrue("$width x $height", halfPixels > MAX_DECODED_PIXELS || (maxOf(width, height) + half - 1) / half > 8192)
      }
    }
  }

  @Test
  fun `元の画素数が極端に多い画像と大きさの分からない画像は読まない`() {
    assertTrue(isDecodableImageSize(8000, 8000))
    assertFalse(isDecodableImageSize(8001, 8000))
    assertFalse(isDecodableImageSize(100_000, 100_000))
    assertFalse(isDecodableImageSize(Int.MAX_VALUE, Int.MAX_VALUE))
    assertFalse(isDecodableImageSize(0, 100))
    assertFalse(isDecodableImageSize(-1, -1))
  }

  /** 試験用の接続。本体の読み出しは [body] で決める。 */
  private class FakeConnection(
    private val status: Int = 200,
    private val length: Long = -1,
    private val body: () -> InputStream = { ByteArrayInputStream(ByteArray(0)) },
  ) : HttpURLConnection(URL("https://pbs.twimg.com/media/a")) {
    val disconnected = CountDownLatch(1)
    val opened = AtomicBoolean(false)
    val requested = CountDownLatch(1)
    val reading = CountDownLatch(1)

    override fun connect() {}

    override fun usingProxy() = false

    override fun disconnect() {
      disconnected.countDown()
    }

    override fun getResponseCode(): Int {
      requested.countDown()
      return status
    }

    override fun getContentLengthLong(): Long = length

    override fun getInputStream(): InputStream {
      opened.set(true)
      return body()
    }
  }

  private fun download(
    connection: HttpURLConnection,
    maxBytes: Long = 100,
    deadline: Long = Long.MAX_VALUE,
    now: () -> Long = { 0 },
    isCancelled: () -> Boolean = { false },
  ) = downloadLimited(connection, maxBytes, deadline, now, isCancelled)

  @Test
  fun `応答が200の画像のバイト列を読む`() {
    val connection = FakeConnection(body = { ByteArrayInputStream(ByteArray(100) { 1 }) })

    assertEquals(100, download(connection)?.size)
  }

  @Test
  fun `応答が200でなければ読まない`() {
    val connection = FakeConnection(status = 404)

    assertNull(download(connection))
    assertFalse(connection.opened.get())
  }

  @Test
  fun `長さが上限を超えると分かる場合は本体を読み始めずに断る`() {
    val connection = FakeConnection(length = 101)

    assertNull(download(connection))
    assertFalse(connection.opened.get())
  }

  @Test
  fun `長さが分からなくても本体が上限を超えたら断る`() {
    assertNull(download(FakeConnection(length = -1, body = { ByteArrayInputStream(ByteArray(101)) })))
    assertEquals(100, download(FakeConnection(length = 100, body = { ByteArrayInputStream(ByteArray(100)) }))?.size)
  }

  @Test
  fun `全体の期限を過ぎたら読みを打ち切る`() {
    val clock = AtomicInteger(0)
    val connection =
      FakeConnection(body = {
        object : InputStream() {
          override fun read(): Int = 1

          override fun read(
            b: ByteArray,
            off: Int,
            len: Int,
          ): Int {
            clock.addAndGet(10)
            return 1
          }
        }
      })

    val failed =
      try {
        download(connection, maxBytes = 1_000_000, deadline = 50, now = { clock.get().toLong() })
        false
      } catch (e: IOException) {
        true
      }

    assertTrue(failed)
  }

  @Test
  fun `取り消された読みは打ち切る`() {
    val connection = FakeConnection(body = { ByteArrayInputStream(ByteArray(10)) })

    val failed =
      try {
        download(connection, isCancelled = { true })
        false
      } catch (e: IOException) {
        true
      }

    assertTrue(failed)
  }

  /** 接続が切られるまで読みが止まったままになる本体。 */
  private fun blockedUntil(connection: () -> FakeConnection): () -> InputStream =
    {
      object : InputStream() {
        override fun read(): Int = block()

        override fun read(
          b: ByteArray,
          off: Int,
          len: Int,
        ): Int = block()

        private fun block(): Int {
          connection().reading.countDown()
          // ソケットの読みと同じく、割り込みでは抜けず、接続が切られたときだけ抜ける
          val limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
          while (connection().disconnected.count > 0 && System.nanoTime() < limit) {
            try {
              Thread.sleep(5)
            } catch (e: InterruptedException) {
              // 無視する
            }
          }
          throw IOException("disconnected")
        }
      }
    }

  private fun loader(
    connection: FakeConnection,
    totalTimeoutMs: Long = IMAGE_TOTAL_TIMEOUT_MS,
  ) = MediaImageLoader(
    maxDimension = 4096,
    openConnection = { connection },
    decode = { _, _ -> null },
    deliver = { it.run() },
    clock = { System.nanoTime() / 1_000_000 },
    totalTimeoutMs = totalTimeoutMs,
  )

  @Test
  fun `取り消すと読み込み中の接続を切り、結果は返さない`() {
    lateinit var connection: FakeConnection
    connection = FakeConnection(body = blockedUntil { connection })
    val loader = loader(connection)
    val results = AtomicInteger(0)

    loader.load("https://pbs.twimg.com/media/a") { results.incrementAndGet() }
    assertTrue(connection.reading.await(5, TimeUnit.SECONDS))
    loader.cancel()

    assertTrue(connection.disconnected.await(5, TimeUnit.SECONDS))
    loader.shutdown()
    assertEquals(0, results.get())
  }

  @Test
  fun `全体の期限が来たら読みが止まっていても接続を切る`() {
    lateinit var connection: FakeConnection
    connection = FakeConnection(body = blockedUntil { connection })
    val loader = loader(connection, totalTimeoutMs = 100)
    val result = CountDownLatch(1)
    var loaded: Bitmap? = null

    loader.load("https://pbs.twimg.com/media/a") {
      loaded = it
      result.countDown()
    }

    assertTrue(connection.disconnected.await(5, TimeUnit.SECONDS))
    assertTrue(result.await(5, TimeUnit.SECONDS))
    assertNull(loaded)
    loader.shutdown()
  }

  @Test
  fun `止めた後の読み込みの要求は例外にせず結果も返さない`() {
    val connection = FakeConnection()
    val loader = loader(connection)
    val results = AtomicInteger(0)

    loader.shutdown()
    loader.load("https://pbs.twimg.com/media/a") { results.incrementAndGet() }
    loader.cancel()
    loader.shutdown()

    assertFalse(connection.requested.await(200, TimeUnit.MILLISECONDS))
    assertEquals(0, results.get())
  }

  @Test
  fun `止めると読み込み中の接続を切る`() {
    lateinit var connection: FakeConnection
    connection = FakeConnection(body = blockedUntil { connection })
    val loader = loader(connection)

    loader.load("https://pbs.twimg.com/media/a") {}
    assertTrue(connection.reading.await(5, TimeUnit.SECONDS))
    loader.shutdown()

    assertTrue(connection.disconnected.await(5, TimeUnit.SECONDS))
  }
}