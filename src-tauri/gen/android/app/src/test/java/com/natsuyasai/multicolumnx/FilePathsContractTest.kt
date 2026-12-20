package com.natsuyasai.multicolumnx

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/** FileProvider の共有範囲（file_paths.xml）が外部ストレージ・キャッシュ全体に広がらないことを固定する。 */
class FilePathsContractTest {
  private fun entries(): List<Element> {
    val file = File("src/main/res/xml/file_paths.xml")
    assertTrue("${file.path} が見つかりません", file.exists())
    val root =
      DocumentBuilderFactory
        .newInstance()
        .newDocumentBuilder()
        .parse(file)
        .documentElement
    return (0 until root.childNodes.length).mapNotNull { root.childNodes.item(it) as? Element }
  }

  @Test
  fun `共有パスにルート全体を公開する指定が無い`() {
    for (e in entries()) {
      val path = e.getAttribute("path")
      assertFalse("${e.tagName} の path が全体公開: '$path'", path.isEmpty() || path == "." || path == "/")
    }
  }

  @Test
  fun `外部ストレージ全体とキャッシュ全体のパス要素を使わない`() {
    val tags = entries().map { it.tagName }
    assertFalse(tags.contains("external-path"))
    assertFalse(tags.contains("cache-path"))
  }
}