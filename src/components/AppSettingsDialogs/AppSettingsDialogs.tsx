// src/components/AppSettingsDialogs/AppSettingsDialogs.tsx
// App 直下で出す設定系ダイアログ（アプリ設定・カラム設定・モバイルのタブ操作）をまとめる。
// 状態を持たない表示専用コンポーネント。
import React from "react";
import { useTranslation } from "react-i18next";
import { AppSettingsPanel } from "@/components/AppSettingsPanel/AppSettingsPanel";
import { SettingsPanel } from "@/components/SettingsPanel/SettingsPanel";
import { TabActionDialog } from "@/components/TabActionDialog/TabActionDialog";
import { isAddingDataDirectory } from "@/hooks/accountWindowFlows";
import type {
  AccountsController,
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import type { AppColumnActions } from "@/hooks/useAppColumnActions";
import type { AppSettingsHandlers } from "@/hooks/useAppSettingsHandlers";
import type { AppStartup } from "@/hooks/useAppStartup";
import type { DialogState } from "@/hooks/useDialogState";
import { findColumnById } from "@/lib/findColumnById";
import { isLeftoverDataDirectory } from "@/store/leftoverDataDirectories";
import { getColumnLabel } from "@/types";

interface AppSettingsDialogsProps {
  store: Pick<AppStoreState, "globalSettings" | "accounts" | "isMobile">;
  columnsApi: Pick<
    ColumnsController,
    | "columns"
    | "recreateAllWebviews"
    | "loadPresetAndRecreateWebviews"
    | "replaceColumnsAndRecreateWebviews"
  >;
  accountsApi: Pick<AccountsController, "retryPendingDataDirectoryDeletions">;
  startup: Pick<
    AppStartup,
    | "appVersion"
    | "updater"
    | "isLinux"
    | "startupHardwareVideoDecodeEnabled"
    | "nativeWayland"
    | "h264Setup"
  >;
  dialogs: Pick<
    DialogState,
    | "showAppSettings"
    | "settingsColumnId"
    | "setSettingsColumnId"
    | "tabActionColumnId"
    | "setTabActionColumnId"
  >;
  settingsHandlers: AppSettingsHandlers;
  actions: Pick<
    AppColumnActions,
    "handleApplyLayout" | "handleApplyColumnDefaults" | "handleReloadPage"
  >;
  onCloseAppSettings: () => void;
  onCloseColumnSettings: () => void;
  onCloseTabAction: () => void;
  onOpenOfficialSettings: () => void;
  onReloadColumn: (columnId: string) => void;
  onRequestColumnRemoval: (columnId: string) => void;
}

type GlobalSettingsDialogProps = Omit<
  AppSettingsDialogsProps,
  | "dialogs"
  | "onCloseColumnSettings"
  | "onCloseTabAction"
  | "onReloadColumn"
  | "onRequestColumnRemoval"
>;

/** アプリ設定パネル（App の状態・操作の配線） */
const GlobalSettingsDialog: React.FC<GlobalSettingsDialogProps> = ({
  store,
  columnsApi,
  accountsApi,
  startup,
  settingsHandlers,
  actions,
  onCloseAppSettings,
  onOpenOfficialSettings,
}) => {
  const { globalSettings } = store;
  const { updater, h264Setup, nativeWayland } = startup;
  // 追加中のアカウントの保存先も、登録が終わるまで削除予定に載っている。削除の失敗ではないので数えない。
  // Linux では、この起動で手放したフォルダは消せても次の起動まで予定に残すので、前回から残っている分だけ数える
  const failedDeletions = globalSettings.pendingDataDirectoryDeletions.filter(
    (dir) =>
      !isAddingDataDirectory(dir) &&
      (!startup.isLinux || isLeftoverDataDirectory(dir)),
  );
  return (
    <AppSettingsPanel
      settings={globalSettings}
      columns={columnsApi.columns}
      accounts={store.accounts}
      onApply={settingsHandlers.handleApplyGlobalSettings}
      onApplyLayout={actions.handleApplyLayout}
      onApplyColumnDefaults={actions.handleApplyColumnDefaults}
      onReloadAllWebviews={columnsApi.recreateAllWebviews}
      onLoadPreset={columnsApi.loadPresetAndRecreateWebviews}
      onReplaceColumnsAndRecreate={columnsApi.replaceColumnsAndRecreateWebviews}
      onExtensionsChanged={settingsHandlers.handleExtensionsChanged}
      extensionPageAccountId={settingsHandlers.extensionPageAccountId}
      appVersion={startup.appVersion}
      updateChecking={updater.checking}
      updateManualResult={updater.manualResult}
      onCheckUpdate={updater.checkManually}
      onOpenOfficialSettings={onOpenOfficialSettings}
      onClose={onCloseAppSettings}
      pendingDataDirectoryDeletionCount={failedDeletions.length}
      onRetryDataDirectoryDeletion={
        accountsApi.retryPendingDataDirectoryDeletions
      }
      isLinux={startup.isLinux}
      startupHardwareVideoDecodeEnabled={
        startup.startupHardwareVideoDecodeEnabled ?? undefined
      }
      nativeWayland={{
        startupEnabled: nativeWayland.startupEnabled,
        active: nativeWayland.active,
        relaunchError: nativeWayland.relaunchError,
        onRelaunch: nativeWayland.relaunchApp,
      }}
      h264Setup={{
        downloadApplicable: h264Setup.downloadApplicable,
        h264Available: h264Setup.h264Available,
        downloadState: h264Setup.downloadState,
        downloadError: h264Setup.downloadError,
        relaunchError: h264Setup.relaunchError,
        onEnable: h264Setup.openFromSettings,
        onRelaunch: h264Setup.relaunchApp,
      }}
    />
  );
};

export const AppSettingsDialogs: React.FC<AppSettingsDialogsProps> = (
  props,
) => {
  const {
    store,
    columnsApi,
    dialogs,
    settingsHandlers,
    actions,
    onCloseColumnSettings,
    onCloseTabAction,
    onReloadColumn,
    onRequestColumnRemoval,
  } = props;
  const { t } = useTranslation();
  const { setTabActionColumnId, setSettingsColumnId } = dialogs;
  const settingsColumn = findColumnById(
    columnsApi.columns,
    dialogs.settingsColumnId,
  );
  const tabActionColumn = findColumnById(
    columnsApi.columns,
    dialogs.tabActionColumnId,
  );

  return (
    <>
      {dialogs.showAppSettings && <GlobalSettingsDialog {...props} />}

      {settingsColumn && (
        <SettingsPanel
          column={settingsColumn}
          onApply={settingsHandlers.handleApplySettings}
          onClose={onCloseColumnSettings}
          onReload={onReloadColumn}
          isMobile={store.isMobile}
        />
      )}

      {tabActionColumn && (
        <TabActionDialog
          columnLabel={getColumnLabel(tabActionColumn, t)}
          onReload={() => {
            setTabActionColumnId(null);
            actions.handleReloadPage(tabActionColumn.id);
          }}
          onSettings={() => {
            setTabActionColumnId(null);
            setSettingsColumnId(tabActionColumn.id);
          }}
          onRemove={() => {
            setTabActionColumnId(null);
            onRequestColumnRemoval(tabActionColumn.id);
          }}
          onClose={onCloseTabAction}
        />
      )}
    </>
  );
};
