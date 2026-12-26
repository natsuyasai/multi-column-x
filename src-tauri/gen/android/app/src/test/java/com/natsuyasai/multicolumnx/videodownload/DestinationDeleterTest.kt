package com.natsuyasai.multicolumnx.videodownload

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DestinationDeleterTest {
  private val calls = mutableListOf<String>()
  private val failures = mutableListOf<Exception?>()

  private fun deleter(
    delete: (String) -> Boolean = {
      calls.add("delete:$it")
      true
    },
    release: (String) -> Unit = { calls.add("release:$it") },
    isEmpty: (String) -> Boolean = { true },
  ) = DestinationDeleter(isEmpty = isEmpty, delete = delete, release = release, onFailure = { failures.add(it) })

  @Test
  fun `削除できたときは何も知らせず削除の後に権限を解放する`() {
    deleter().delete("content://x/1")

    assertEquals(listOf("delete:content://x/1", "release:content://x/1"), calls)
    assertTrue(failures.isEmpty())
  }

  @Test
  fun `保存先のアプリが削除に対応していなくても例外を投げず権限を解放する`() {
    deleter(delete = {
      calls.add("delete")
      false
    }).delete("content://x/1")

    assertEquals(listOf("delete", "release:content://x/1"), calls)
    assertEquals(1, failures.size)
    assertNull(failures.single())
  }

  @Test
  fun `削除が例外になっても投げ直さず知らせ権限を解放する`() {
    deleter(delete = { throw UnsupportedOperationException("not supported") }).delete("content://x/1")

    assertTrue(failures.single() is UnsupportedOperationException)
    assertEquals(listOf("release:content://x/1"), calls)
  }

  @Test
  fun `削除に成功した後の解放が例外になっても投げ直さず削除の失敗として知らせない`() {
    deleter(release = { throw SecurityException("no grant") }).delete("content://x/1")

    assertEquals(listOf("delete:content://x/1"), calls)
    assertTrue(failures.isEmpty())
  }

  @Test
  fun `削除に失敗して解放も例外になったときは削除の失敗を1回だけ知らせる`() {
    deleter(
      delete = { throw UnsupportedOperationException("not supported") },
      release = { throw SecurityException("no grant") },
    ).delete("content://x/1")

    assertEquals(1, failures.size)
    assertTrue(failures.single() is UnsupportedOperationException)
  }

  @Test
  fun `中身のある既存のファイルは削除せず権限だけを解放する`() {
    deleter(isEmpty = { false }).delete("content://x/1")

    assertEquals(listOf("release:content://x/1"), calls)
    assertTrue(failures.isEmpty())
  }

  @Test
  fun `大きさを確かめられないときは削除しない`() {
    deleter(isEmpty = { throw SecurityException("no grant") }).delete("content://x/1")

    assertEquals(listOf("release:content://x/1"), calls)
  }

  @Test
  fun `空の保存先へ書きかけて失敗したものは中身があっても削除する`() {
    var empty = true
    val deleter = deleter(isEmpty = { empty })
    deleter.beforeWrite("content://x/1")
    empty = false

    deleter.delete("content://x/1")

    assertEquals(listOf("delete:content://x/1", "release:content://x/1"), calls)
  }

  @Test
  fun `書き終えた保存先は書きかけとして扱わない`() {
    var empty = true
    val deleter = deleter(isEmpty = { empty })
    deleter.beforeWrite("content://x/1")
    empty = false
    deleter.afterWrite("content://x/1")

    deleter.delete("content://x/1")

    assertEquals(listOf("release:content://x/1"), calls)
  }
}