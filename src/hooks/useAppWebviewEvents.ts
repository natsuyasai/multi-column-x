// カラム WebView から届くイベントの購読（App の配線）。購読の順序は App から切り出す前と同じに保つ。
import type {
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import {
  useApiRateLimitReports,
  useColumnCrashRecovery,
  useColumnFocusClearsUnread,
  useNewPostsNotification,
  useOfficialSettingsBroadcast,
  useOfficialSettingsPopupReload,
  useTimelineResponseReports,
  useWebviewScrollRelay,
} from "@/hooks/useWebviewEvents";

/** WebView 内の横ホイール → スクロールバー追従、新着カウント → バッジ・デスクトップ通知 など */
export function useAppWebviewEvents(
  store: AppStoreState,
  columnsApi: ColumnsController,
): void {
  useApiRateLimitReports(store.setApiRateLimit);
  useTimelineResponseReports();
  useColumnCrashRecovery(columnsApi.recreateColumnWebview);
  useColumnFocusClearsUnread(store.clearUnreadCount);
  useNewPostsNotification(store.setUnreadCount);
  useOfficialSettingsBroadcast();
  useOfficialSettingsPopupReload(columnsApi.recreateAllWebviews);
  useWebviewScrollRelay(columnsApi.scrollbarRef);
}
