package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.util.isBrowsableUrl
import com.natsuyasai.multicolumnx.util.isInternalUrl

/** WebView 内で要求された遷移の扱い。 */
enum class LinkNavigation {
  /** WebView にそのまま進めさせる。 */
  STAY,

  /** 遷移を止めて、外部ブラウザで開く。 */
  OPEN_BROWSER,

  /** 遷移を止めて、何もしない。 */
  BLOCK,
}

/**
 * 遷移の扱いを決める。
 * ページ内の埋め込み（iframe）の読み込みで外部ブラウザが開かないよう、対象はメインフレームだけにする。
 */
fun decideLinkNavigation(
  url: String,
  isMainFrame: Boolean,
): LinkNavigation =
  when {
    !isMainFrame || isInternalUrl(url) -> LinkNavigation.STAY
    isBrowsableUrl(url) -> LinkNavigation.OPEN_BROWSER
    else -> LinkNavigation.BLOCK
  }