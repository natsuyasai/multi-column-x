package com.natsuyasai.multicolumnx.media

import android.webkit.WebView

/** 拡大表示の要求元になる WebView（カラム・ポップアップ）を id から引く。UI スレッドから使う。 */
interface MediaSourceLookup {
  /** id のカラム WebView。無ければ null。 */
  fun columnWebView(id: String): WebView?

  /** id のポップアップ WebView。無ければ null。 */
  fun popupWebView(id: String): WebView?

  /** id が最前面のポップアップなら、その WebView。 */
  fun topPopupWebView(id: String): WebView?
}