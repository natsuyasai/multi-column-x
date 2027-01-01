// src/App.tsx
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { AppColumnArea } from "@/components/AppColumnArea/AppColumnArea";
import { AppNavigationBar } from "@/components/AppNavigationBar/AppNavigationBar";
import { AppPrimaryDialogs } from "@/components/AppPrimaryDialogs/AppPrimaryDialogs";
import { AppSettingsDialogs } from "@/components/AppSettingsDialogs/AppSettingsDialogs";
import type { AppStoreState } from "@/hooks/appControllerTypes";
import { useAppColumnActions } from "@/hooks/useAppColumnActions";
import { useAppColumnEvacuation } from "@/hooks/useAppColumnEvacuation";
import { useAppDialogHandlers } from "@/hooks/useAppDialogHandlers";
import { useAppKeyboardShortcuts } from "@/hooks/useAppKeyboardShortcuts";
import { useAppSettingsHandlers } from "@/hooks/useAppSettingsHandlers";
import { useAppStartup } from "@/hooks/useAppStartup";
import { useAppWebviewEvents } from "@/hooks/useAppWebviewEvents";
import { useAutoReloadRuntime } from "@/hooks/useAutoReloadRuntime";
import { useComposeKeepOpenSync } from "@/hooks/useComposeKeepOpenSync";
import styles from "./App.module.scss";
import { AppUpdateDialogs } from "./components/AppUpdateDialogs/AppUpdateDialogs";
import { ShortcutHelpDialog } from "./components/ShortcutHelpDialog/ShortcutHelpDialog";
import { useAccounts } from "./hooks/useAccounts";
import { useAppLanguage } from "./hooks/useAppLanguage";
import { useColumnNavigation } from "./hooks/useColumnNavigation";
import { useColumns } from "./hooks/useColumns";
import { useDialogState } from "./hooks/useDialogState";
import { usePendingColumnRemoval } from "./hooks/usePendingColumnRemoval";
import { usePopupWindowHandlers } from "./hooks/usePopupWindowHandlers";
import { useTheme } from "./hooks/useTheme";
import { getTopBarHeight } from "./lib/gridLayout";
import { useAppStore } from "./store/useAppStore";

// API レート制限と未読数は頻繁に変わる。App で購読すると更新のたびに画面全体が再描画されるため、
// 表示する部品だけが購読する。
const NavigationBarWithRateLimits: React.FC<
  Omit<React.ComponentProps<typeof AppNavigationBar>, "store"> & {
    store: AppStoreState;
  }
> = ({ store, ...props }) => {
  const apiRateLimits = useAppStore((s) => s.apiRateLimits);
  return <AppNavigationBar store={{ ...store, apiRateLimits }} {...props} />;
};

const ColumnAreaWithUnreadCounts: React.FC<
  Omit<React.ComponentProps<typeof AppColumnArea>, "unreadCounts">
> = (props) => {
  const unreadCounts = useAppStore((s) => s.unreadCounts);
  return <AppColumnArea unreadCounts={unreadCounts} {...props} />;
};

/**
 * App 用のストアの状態。apiRateLimits と unreadCounts の変化では再描画しないので、
 * この戻り値からその 2 つを読んで表示しないこと（古いまま残る）。
 */
function useAppStoreState(): AppStoreState {
  useAppStore(
    useShallow(({ apiRateLimits: _a, unreadCounts: _u, ...rest }) => rest),
  );
  return useAppStore.getState();
}

// フック（effect）の呼び出し順は意味を持つ（effect は宣言順に実行される）。並べ替えないこと。
const App: React.FC = () => {
  const store = useAppStoreState();
  const { isMobile, accounts, globalSettings, topBarExpanded } = store;
  const columnsApi = useColumns();
  const { columns, columnBounds, scrollbarRef, recreateColumnWebview } =
    columnsApi;
  const accountsApi = useAccounts(columnsApi.recreateAllWebviews);
  const dialogs = useDialogState();
  const dialogHandlers = useAppDialogHandlers(dialogs);

  const topBarHeight = getTopBarHeight(topBarExpanded);
  // 起動時初期化（表示倍率 → プラットフォーム属性 → 設定ロード・カラム復元 → 更新確認など）
  const startup = useAppStartup({
    store,
    columnsApi,
    accountsApi,
    topBarHeight,
  });
  // APIレート制限ポップオーバーの開閉状態（カラムWebView退避判定の anyDialogOpen に含めるため）
  const [apiRateLimitPopoverOpen, setApiRateLimitPopoverOpen] = useState(false);
  const [autoReloadPausePopoverOpen, setAutoReloadPausePopoverOpen] =
    useState(false);

  // 本体UIのテーマを data-theme 属性へ反映する。戻り値（解決済みテーマ）は
  // モバイルスワイプバーのネイティブオーバーレイ同期にも再利用する（matchMedia 購読の重複を避ける）。
  const resolvedTheme = useTheme(globalSettings.theme);
  useAppLanguage(globalSettings.language);
  const { t } = useTranslation();

  useAppWebviewEvents(store, columnsApi);
  useAutoReloadRuntime();
  useComposeKeepOpenSync();

  // カラム削除の確認ダイアログ。id のみ保持し、対象カラムは都度 columns から導出する
  const columnRemoval = usePendingColumnRemoval(
    columns,
    columnsApi.handleRemoveColumn,
  );

  // リンクポップアップ・公式設定ポップアップ・投稿ウィンドウの起動処理をまとめたフック。
  const popup = usePopupWindowHandlers({
    accounts,
    defaultAccountId: globalSettings.defaultAccountId,
    setShowLinkPopupDialog: dialogs.setShowLinkPopupDialog,
    setShowAppSettings: dialogs.setShowAppSettings,
    setShowOfficialSettingsDialog: dialogs.setShowOfficialSettingsDialog,
  });

  // ダイアログ表示中のカラム WebView 退避/復元とモバイルスワイプバーの同期（呼び出し位置を動かさないこと）
  const anyDialogOpen = useAppColumnEvacuation({
    store,
    columnsApi,
    accountsApi,
    startup,
    dialogOpen: dialogs.dialogOpen,
    columnRemovalOpen: !!columnRemoval.pendingColumnRemoval,
    apiRateLimitPopoverOpen,
    autoReloadPausePopoverOpen,
    resolvedTheme,
  });

  // カラムへのジャンプ・手動更新（先頭スクロール＋リロード）をまとめたフック。
  const navigation = useColumnNavigation({
    columns,
    columnBounds,
    scrollbarRef,
    dialogOpen: dialogs.dialogOpen,
    recreateColumnWebview,
  });

  // カラム・アカウント操作（ページ再読み込み・タブ操作・カラム追加・配置／既定値の適用など）
  const actions = useAppColumnActions({
    store,
    columnsApi,
    dialogs,
    jumpToColumnWhenReady: navigation.jumpToColumnWhenReady,
  });

  // 拡張機能の変更後の再読込・拡張機能ページを開くアカウント・設定の「適用」
  const settingsHandlers = useAppSettingsHandlers({
    store,
    columnsApi,
    setSettingsColumnId: dialogs.setSettingsColumnId,
  });

  useAppKeyboardShortcuts({
    popup,
    dialogHandlers,
    actions,
    navigation,
    disabled: anyDialogOpen,
  });

  if (!store.isLoaded) {
    return (
      <div className={styles.loading} role="status">
        <span>{t("messages:app.loading")}</span>
      </div>
    );
  }

  return (
    <div className={styles.app}>
      <NavigationBarWithRateLimits
        store={store}
        columnsApi={columnsApi}
        dialogHandlers={dialogHandlers}
        actions={actions}
        navigation={navigation}
        onComposeTweet={popup.handleComposeTweet}
        onRequestColumnRemoval={columnRemoval.requestColumnRemoval}
        onApiRateLimitPopoverOpenChange={setApiRateLimitPopoverOpen}
        onAutoReloadPausePopoverOpenChange={setAutoReloadPausePopoverOpen}
      />
      <ColumnAreaWithUnreadCounts
        isMobile={isMobile}
        containerRef={columnsApi.containerRef}
        scrollbarRef={scrollbarRef}
        onScrollbarScroll={columnsApi.handleScrollbarScroll}
        onWake={columnsApi.wakeColumn}
        columns={columns}
        accounts={accounts}
        columnBounds={columnBounds}
        topBarHeight={topBarHeight}
        onReload={navigation.handleReload}
        onReloadPage={actions.handleReloadPage}
        onScrollTop={navigation.handleDoubleTapColumn}
        onSettings={dialogs.setSettingsColumnId}
        onClose={columnRemoval.requestColumnRemoval}
        onClearUnread={store.clearUnreadCount}
      />

      <AppPrimaryDialogs
        store={store}
        columns={columns}
        dialogs={dialogs}
        dialogHandlers={dialogHandlers}
        popup={popup}
        accountsApi={accountsApi}
        columnRemoval={columnRemoval}
        actions={actions}
      />

      <AppSettingsDialogs
        store={store}
        columnsApi={columnsApi}
        accountsApi={accountsApi}
        startup={startup}
        dialogs={dialogs}
        settingsHandlers={settingsHandlers}
        actions={actions}
        onCloseAppSettings={dialogHandlers.handleCloseAppSettings}
        onCloseColumnSettings={dialogHandlers.handleCloseColumnSettings}
        onCloseTabAction={dialogHandlers.handleCloseTabAction}
        onOpenOfficialSettings={popup.handleOpenOfficialSettings}
        onReloadColumn={navigation.handleReload}
        onRequestColumnRemoval={columnRemoval.requestColumnRemoval}
      />

      <AppUpdateDialogs
        updater={startup.updater}
        whatsNew={startup.whatsNew}
        h264Setup={startup.h264Setup}
        onOpenReleasePage={startup.handleOpenReleasePage}
      />

      {dialogs.showShortcutHelp && (
        <ShortcutHelpDialog onClose={dialogHandlers.handleCloseShortcutHelp} />
      )}
    </div>
  );
};

export default App;
