package com.natsuyasai.multicolumnx.bridge

/**
 * ポップアップ WebView 内の JS（popup_toolbar）から addWebMessageListener 経由で届く
 * [BridgeMessage] を、対応するコールバックへ振り分けるハンドラ。
 *
 * Android のポップアップはネイティブ WebView のため Tauri IPC（window.__TAURI__）が存在せず、
 * アカウント切替セレクタの変更を Rust に届ける経路としてこのハンドラを使う。
 * JS からは window.__mcxPopupBridge.postMessage(JSON文字列) で呼び出される
 * （type: "switchPopupSession" / "reportOfficialSettings" / "closePopup" / "downloadVideo"）。
 *
 * ページのスクリプトは X 側の都合や改ざんで何でも送れるため、送信元のアカウントと URL はメッセージから読まない。
 * アカウントの切替先（利用者の選択）だけはメッセージの値を使い、登録済みかを Rust が確かめる。
 *
 * addWebMessageListener のコールバックは UI スレッドから呼ばれる
 * （addJavascriptInterface の JavaBridge スレッドとは異なる）。
 *
 * @param accountId このポップアップを作ったときのアカウント。無ければ空文字
 * @param currentUrl WebView の現在の URL。UI スレッドで呼ばれる
 */
class PopupSessionBridge(
  private val popupId: String,
  private val accountId: String,
  private val currentUrl: () -> String?,
  private val onSwitchSession: (popupId: String, accountId: String, url: String) -> Unit,
  private val onReportOfficialSettings: (accountId: String, snapshot: String) -> Unit,
  private val onClosePopup: (popupId: String) -> Unit,
  private val onDownloadVideo: (payloadJson: String) -> Unit,
) {
  fun handle(message: BridgeMessage) {
    when (message) {
      is BridgeMessage.SwitchPopupSession -> {
        val url = currentUrl() ?: return
        onSwitchSession(popupId, message.accountId, url)
      }
      is BridgeMessage.ReportOfficialSettings ->
        if (accountId.isNotEmpty()) onReportOfficialSettings(accountId, message.snapshot)
      BridgeMessage.ClosePopup -> onClosePopup(popupId)
      is BridgeMessage.DownloadVideo -> onDownloadVideo(message.payloadJson)
      else -> Unit
    }
  }
}