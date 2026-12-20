import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS } from "@/constants/ipc";

/** 動画ダウンロードの通知を表示できるか（Android）。確認できなかったときは reject する */
export function canShowVideoNotifications(): Promise<boolean> {
  return invoke<boolean>(IPC_COMMANDS.CAN_SHOW_VIDEO_NOTIFICATIONS);
}

/** このアプリの通知の設定画面を開く（Android）。開けなかったときは reject する */
export function openNotificationSettings(): Promise<void> {
  return invoke<void>(IPC_COMMANDS.OPEN_NOTIFICATION_SETTINGS);
}
