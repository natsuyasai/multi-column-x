package com.natsuyasai.multicolumnx.web

import com.natsuyasai.multicolumnx.util.isInternalUrl
import com.natsuyasai.multicolumnx.util.isLoginUrl
import com.natsuyasai.multicolumnx.util.isOpenableExternally
import com.natsuyasai.multicolumnx.util.isWebUrl
import com.natsuyasai.multicolumnx.util.isXHomeUrl
import com.natsuyasai.multicolumnx.util.isXSiteUrl
import com.natsuyasai.multicolumnx.util.isXTopUrl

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

/** [recoveryUrl]（最初に開く URL）の WebView が X 以外のサイトを開くためのものか。 */
fun isExternalSite(recoveryUrl: String): Boolean = isWebUrl(recoveryUrl) && !isInternalUrl(recoveryUrl)

/**
 * ログイン画面が出たときに、最初に開いた URL を読み直してよい組み合わせか。
 * Cookie の反映が遅れて X のカラムにログイン画面が出たときの復帰なので、外部サイトの中で
 * 利用者が「X でログイン」を選んだときは戻さない。ポップアップは X のサブドメインも開くため、それも含める。
 */
fun shouldRecoverFromLogin(
  url: String,
  recoveryUrl: String,
): Boolean =
  isXSiteUrl(recoveryUrl) &&
    !isLoginUrl(recoveryUrl) &&
    (isLoginUrl(url) || isLoggedOutTop(url, recoveryUrl))

/**
 * 未ログインで /home を開いたときに X が表示するトップページ（/）か。
 * ログイン済みなら / は /home へ移るので、/home を開いた WebView なら読み直しても行き先は変わらない。
 */
private fun isLoggedOutTop(
  url: String,
  recoveryUrl: String,
): Boolean = isXTopUrl(url) && isXHomeUrl(recoveryUrl)

/**
 * 開いた直後にログイン画面へ移ったので、最初に開いた URL を読み直すか。
 * X の自動の移動は履歴を置き換えるので、最初に開いたページのまま（[canGoBack] が false）になる。
 * 利用者が X のメニューからアカウントの追加を選んだときなどは履歴が増えるので、戻さない。
 */
fun shouldRecoverAtStart(
  url: String,
  recoveryUrl: String,
  canGoBack: Boolean,
): Boolean = !canGoBack && shouldRecoverFromLogin(url, recoveryUrl)