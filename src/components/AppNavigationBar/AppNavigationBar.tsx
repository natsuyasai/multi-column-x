// src/components/AppNavigationBar/AppNavigationBar.tsx
// App 上部（デスクトップの TopBar）／下部（モバイルの MobileTabBar）のナビゲーションの出し分け。
// 状態を持たない表示専用コンポーネント。
import React from "react";
import { MobileTabBar } from "@/components/MobileTabBar/MobileTabBar";
import { TopBar } from "@/components/TopBar/TopBar";
import type {
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import type { AppColumnActions } from "@/hooks/useAppColumnActions";
import type { AppDialogHandlers } from "@/hooks/useAppDialogHandlers";
import type { useColumnNavigation } from "@/hooks/useColumnNavigation";
import { normalizeAutoReloadTiming } from "@/lib/autoReloadTiming";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";

interface AppNavigationBarProps {
  store: Pick<
    AppStoreState,
    | "isMobile"
    | "accounts"
    | "topBarExpanded"
    | "globalSettings"
    | "apiRateLimits"
  >;
  columnsApi: Pick<
    ColumnsController,
    | "columns"
    | "activeColumnId"
    | "selectColumn"
    | "swipeState"
    | "handleMoveColumnGroup"
  >;
  dialogHandlers: Pick<
    AppDialogHandlers,
    | "handleOpenAddColumnDialog"
    | "handleOpenAccountManager"
    | "handleOpenAppSettings"
    | "handleOpenLinkPopup"
  >;
  actions: Pick<AppColumnActions, "handleToggleTopBar" | "handleTabAction">;
  navigation: Pick<
    ReturnType<typeof useColumnNavigation>,
    "handleReloadAll" | "handleJumpToColumn" | "handleDoubleTapColumn"
  >;
  onComposeTweet: () => void;
  onRequestColumnRemoval: (columnId: string) => void;
  onApiRateLimitPopoverOpenChange: (isOpen: boolean) => void;
  onAutoReloadPausePopoverOpenChange: (isOpen: boolean) => void;
}

export const AppNavigationBar: React.FC<AppNavigationBarProps> = ({
  store,
  columnsApi,
  dialogHandlers,
  actions,
  navigation,
  onComposeTweet,
  onRequestColumnRemoval,
  onApiRateLimitPopoverOpenChange,
  onAutoReloadPausePopoverOpenChange,
}) => {
  const reloadAllPhase = useAutoReloadStore((s) => s.reloadAllPhase);
  // 厳密に切り替えた直後はゲートの状態に関わらず押せる
  const reloadAllDisabled =
    normalizeAutoReloadTiming(store.globalSettings.autoReloadTiming) ===
      "jitter" && reloadAllPhase !== "idle";
  return (
    <>
      {!store.isMobile && (
        <TopBar
          columns={columnsApi.columns}
          accounts={store.accounts}
          expanded={store.topBarExpanded}
          onToggleExpand={actions.handleToggleTopBar}
          onAddColumn={dialogHandlers.handleOpenAddColumnDialog}
          onAccountManager={dialogHandlers.handleOpenAccountManager}
          onAppSettings={dialogHandlers.handleOpenAppSettings}
          onReloadAll={navigation.handleReloadAll}
          reloadAllDisabled={reloadAllDisabled}
          onComposeTweet={onComposeTweet}
          onOpenLinkPopup={dialogHandlers.handleOpenLinkPopup}
          onJumpToColumn={navigation.handleJumpToColumn}
          onClose={onRequestColumnRemoval}
          onReorderColumnGroup={columnsApi.handleMoveColumnGroup}
          apiRateLimitMonitorEnabled={
            store.globalSettings.apiRateLimitMonitorEnabled
          }
          apiRateLimits={store.apiRateLimits}
          onApiRateLimitPopoverOpenChange={onApiRateLimitPopoverOpenChange}
          onAutoReloadPausePopoverOpenChange={
            onAutoReloadPausePopoverOpenChange
          }
        />
      )}
      {store.isMobile && (
        <MobileTabBar
          columns={columnsApi.columns}
          accounts={store.accounts}
          activeColumnId={columnsApi.activeColumnId}
          onSelectColumn={columnsApi.selectColumn}
          onAddColumn={dialogHandlers.handleOpenAddColumnDialog}
          onAccountManager={dialogHandlers.handleOpenAccountManager}
          onAppSettings={dialogHandlers.handleOpenAppSettings}
          onOpenLinkPopup={dialogHandlers.handleOpenLinkPopup}
          onComposeTweet={onComposeTweet}
          onTabAction={actions.handleTabAction}
          onDoubleTapColumn={navigation.handleDoubleTapColumn}
          swipeState={columnsApi.swipeState}
          apiRateLimitMonitorEnabled={
            store.globalSettings.apiRateLimitMonitorEnabled
          }
          apiRateLimits={store.apiRateLimits}
          onApiRateLimitPopoverOpenChange={onApiRateLimitPopoverOpenChange}
          onAutoReloadPausePopoverOpenChange={
            onAutoReloadPausePopoverOpenChange
          }
        />
      )}
    </>
  );
};
