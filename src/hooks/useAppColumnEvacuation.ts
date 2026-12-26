// App の「ダイアログ表示中のカラム WebView 退避」の配線。
// 子 WebView は OS ネイティブで z-index が効かないため、ダイアログ・ポップオーバーが 1 つでも開いていれば
// 全カラム WebView を画面外へ退避する（詳細は docs/development/column-layout-notes.md）。
// useColumnWebviewEvacuation の effect の実行順は App 内の呼び出し位置で決まるため、
// このフックを App 内で動かさないこと。
import type {
  AccountsController,
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import type { AppStartup } from "@/hooks/useAppStartup";
import { useColumnWebviewEvacuation } from "@/hooks/useColumnWebviewEvacuation";
import type { DialogState } from "@/hooks/useDialogState";
import type { ResolvedTheme } from "@/lib/theme";

interface UseAppColumnEvacuationArgs {
  store: Pick<
    AppStoreState,
    "topBarExpanded" | "isMobile" | "globalSettings" | "settingsLoadNotice"
  >;
  columnsApi: Pick<
    ColumnsController,
    "setDialogOpen" | "hideColumnWebviews" | "recalculateAllBounds"
  >;
  accountsApi: Pick<
    AccountsController,
    "pendingAccountName" | "pendingRemoval" | "accountNotice"
  >;
  startup: Pick<
    AppStartup,
    | "updater"
    | "whatsNew"
    | "h264Setup"
    | "uiScaleFactor"
    | "columnsRestored"
    | "visibleColumnsReady"
  >;
  dialogOpen: DialogState["dialogOpen"];
  columnRemovalOpen: boolean;
  apiRateLimitPopoverOpen: boolean;
  autoReloadPausePopoverOpen: boolean;
  resolvedTheme: ResolvedTheme;
}

/** カラム WebView を退避させるべきダイアログ・ポップオーバーが 1 つでも開いているか */
function isAnyDialogOpen(open: Record<string, boolean>): boolean {
  return Object.values(open).some(Boolean);
}

/**
 * ダイアログ表示・TopBar 開閉・アプリUI倍率の変化に応じたカラム WebView の退避/復元と、
 * モバイルスワイプバーの同期。
 * 戻り値は、退避の対象になるダイアログ・ポップオーバーが 1 つでも開いているか。
 */
export function useAppColumnEvacuation({
  store,
  columnsApi,
  accountsApi,
  startup,
  dialogOpen,
  columnRemovalOpen,
  apiRateLimitPopoverOpen,
  autoReloadPausePopoverOpen,
  resolvedTheme,
}: UseAppColumnEvacuationArgs): boolean {
  // ダイアログ表示中は列WebViewをオフスクリーンへ退避（native WebViewはz-indexを無視するため）
  // 更新ポップアップ・アカウント名入力ダイアログも同様に退避対象に含める。
  const anyDialogOpen = isAnyDialogOpen({
    dialogOpen,
    updateAvailable: !!startup.updater.available,
    whatsNewOpen: !!startup.whatsNew.selection,
    h264DialogOpen: startup.h264Setup.isDialogOpen,
    accountNameOpen: !!accountsApi.pendingAccountName,
    accountRemovalOpen: !!accountsApi.pendingRemoval,
    columnRemovalOpen,
    accountNoticeOpen: !!accountsApi.accountNotice,
    settingsLoadNoticeOpen: !!store.settingsLoadNotice,
    apiRateLimitPopoverOpen,
    autoReloadPausePopoverOpen,
  });

  useColumnWebviewEvacuation({
    anyDialogOpen,
    topBarExpanded: store.topBarExpanded,
    uiScaleFactor: startup.uiScaleFactor,
    columnsRestored: startup.columnsRestored,
    visibleColumnsReady: startup.visibleColumnsReady,
    isMobile: store.isMobile,
    globalSettings: store.globalSettings,
    resolvedTheme,
    setDialogOpen: columnsApi.setDialogOpen,
    hideColumnWebviews: columnsApi.hideColumnWebviews,
    recalculateAllBounds: columnsApi.recalculateAllBounds,
  });

  return anyDialogOpen;
}
