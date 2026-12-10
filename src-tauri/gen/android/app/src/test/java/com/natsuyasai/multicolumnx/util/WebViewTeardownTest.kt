package com.natsuyasai.multicolumnx.util

import org.junit.Assert.assertEquals
import org.junit.Test

class WebViewTeardownTest {
  private class View(
    val name: String,
  )

  private val events = mutableListOf<String>()
  private val errors = mutableListOf<Exception>()
  private var failOn: String? = null

  private val teardown =
    WebViewTeardown<View>(
      detach = { events.add("detach:${it.name}") },
      destroy = {
        events.add("destroy:${it.name}")
        if (it.name == failOn) error("destroy 失敗: ${it.name}")
      },
      onError = { errors.add(it) },
    )

  @Test
  fun `全対象が画面から外された後に1回ずつ破棄される`() {
    teardown.run(listOf(WebViewTeardown.Target(View("a")), WebViewTeardown.Target(View("b"))))

    assertEquals(listOf("detach:a", "destroy:a", "detach:b", "destroy:b"), events)
  }

  @Test
  fun `同じ参照のWebViewは1回だけ破棄される`() {
    val shared = View("a")

    teardown.run(listOf(WebViewTeardown.Target(shared), WebViewTeardown.Target(shared), WebViewTeardown.Target(View("b"))))

    assertEquals(listOf("detach:a", "destroy:a", "detach:b", "destroy:b"), events)
  }

  @Test
  fun `破棄の前にbeforeが破棄の後にafterが呼ばれる`() {
    teardown.run(
      listOf(
        WebViewTeardown.Target(View("a"), before = { events.add("before") }, after = { events.add("after") }),
      ),
    )

    assertEquals(listOf("before", "detach:a", "destroy:a", "after"), events)
  }

  @Test
  fun `1つの破棄が例外でも残りは破棄されafterも呼ばれる`() {
    failOn = "a"

    teardown.run(
      listOf(
        WebViewTeardown.Target(View("a"), after = { events.add("after:a") }),
        WebViewTeardown.Target(View("b"), after = { events.add("after:b") }),
      ),
    )

    assertEquals(listOf("detach:a", "destroy:a", "after:a", "detach:b", "destroy:b", "after:b"), events)
    assertEquals(1, errors.size)
  }

  @Test
  fun `beforeや外す処理が例外でも破棄まで進む`() {
    val t =
      WebViewTeardown<View>(
        detach = { error("detach 失敗") },
        destroy = { events.add("destroy:${it.name}") },
        onError = { errors.add(it) },
      )

    t.run(listOf(WebViewTeardown.Target(View("a"), before = { error("before 失敗") }, after = { events.add("after") })))

    assertEquals(listOf("destroy:a", "after"), events)
    assertEquals(2, errors.size)
  }

  @Test
  fun `対象が空でも何も起きない`() {
    teardown.run(emptyList())

    assertEquals(emptyList<String>(), events)
    assertEquals(0, errors.size)
  }
}