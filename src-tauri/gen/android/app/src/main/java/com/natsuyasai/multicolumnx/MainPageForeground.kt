package com.natsuyasai.multicolumnx

/**
 * メイン画面（React）へアプリの前面・背面を伝える JS（自動更新の「裏に回っている間は更新しない」用）。
 * メイン UI の WebView は背面でも visibilityState が変わらないため、onPause / onResume から通知する。
 * 入口が未登録（画面の準備前）でも例外にしない。
 */
fun mainPageForegroundScript(foreground: Boolean): String =
  "(function(){try{if(window.__mcxSetAppForeground)window.__mcxSetAppForeground($foreground)}catch(e){}})()"
