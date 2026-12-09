package com.natsuyasai.multicolumnx

/** ソースを文字列として検査する契約テスト用の共通処理。 */
object SourceText {
  private val backslash = 92.toChar()

  /** コメントと文字列・文字リテラルの中身を空白に置き換える（長さと改行は保つ）。 */
  fun mask(src: String): String {
    val out = StringBuilder(src)
    var i = 0

    fun blank(
      from: Int,
      to: Int,
    ) {
      for (k in from until to) if (out[k] != '\n') out[k] = ' '
    }
    while (i < src.length) {
      when {
        src.startsWith("//", i) -> {
          val end = src.indexOf('\n', i).let { if (it < 0) src.length else it }
          blank(i, end)
          i = end
        }
        src.startsWith("/*", i) -> {
          val end = src.indexOf("*/", i + 2).let { if (it < 0) src.length else it + 2 }
          blank(i, end)
          i = end
        }
        src.startsWith("\"\"\"", i) -> {
          val end = src.indexOf("\"\"\"", i + 3).let { if (it < 0) src.length else it + 3 }
          blank(i, end)
          i = end
        }
        src[i] == '"' || src[i] == '\'' -> {
          val quote = src[i]
          var j = i + 1
          while (j < src.length && src[j] != quote && src[j] != '\n') {
            if (src[j] == backslash) j++
            j++
          }
          val end = minOf(j + 1, src.length)
          blank(i, end)
          i = end
        }
        else -> i++
      }
    }
    return out.toString()
  }

  /** open の位置の `{` に対応する `}` の次の位置を返す。 */
  fun matchingEnd(
    code: String,
    open: Int,
  ): Int {
    var depth = 0
    for (k in open until code.length) {
      when (code[k]) {
        '{' -> depth++
        '}' -> {
          depth--
          if (depth == 0) return k + 1
        }
      }
    }
    error("閉じ括弧が見つかりません")
  }
}