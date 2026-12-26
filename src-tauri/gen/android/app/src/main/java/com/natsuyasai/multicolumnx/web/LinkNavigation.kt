package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.util.isInternalUrl
import com.natsuyasai.multicolumnx.util.isOpenableExternally
import com.natsuyasai.multicolumnx.util.isWebUrl

/** WebView 内で要求された遷移の扱い。 */
enum class LinkNavigation {
  /** WebView にそのまま進めさせる。 */
  STAY,

  /** 遷移を止めて、外部ブラウザ（メール・電話のリンクなら対応するアプリ）で開く。 */
  OPEN_BROWSER,

  /** 遷移を止めて、何もしない。 */
  BLOCK,
}

/**
 * 遷移の扱いを決める。
 * ページ内の埋め込み（iframe）の読み込みで外部ブラウザが開かないよう、対象はメインフレームだけにする。
 *
 * @param isExternalSite X 以外のサイトを開くための WebView か（外部サイトのカラムや、リンクのポップアップ）。
 *   http / https はその中で進める。外部ブラウザへ渡すと、最初の URL がリダイレクトしただけで中身が空になる
 */
fun decideLinkNavigation(
  url: String,
  isMainFrame: Boolean,
  isExternalSite: Boolean,
): LinkNavigation =
  when {
    !isMainFrame || isInternalUrl(url) -> LinkNavigation.STAY
    isExternalSite && isWebUrl(url) -> LinkNavigation.STAY
    isOpenableExternally(url) -> LinkNavigation.OPEN_BROWSER
    else -> LinkNavigation.BLOCK
  }