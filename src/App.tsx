// src/App.tsx
import { platform } from "@tauri-apps/plugin-os";
import React, {
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { columnDisplayName } from "@/components/TopBar/columnDisplay";
import { sortByOrder } from "@/lib/columnOrder";
import { logError } from "@/lib/log";
import { isExternalColumn } from "@/services/externalColumn";
import { openReleasePage } from "@/services/releasePage";
import { getColumnLabel } from "@/types";
import type { Column } from "@/types";
import styles from "./App.module.scss";
import { AccountManager } from "./components/AccountManager/AccountManager";
import { AccountNameDialog } from "./components/AccountNameDialog/AccountNameDialog";
import { AddColumnDialog } from "./components/AddColumnDialog/AddColumnDialog";
import { AppSettingsPanel } from "./components/AppSettingsPanel/AppSettingsPanel";
import { ColumnHeader } from "./components/ColumnHeader/ColumnHeader";
import { ConfirmDialog } from "./components/ConfirmDialog/ConfirmDialog";
import { H264SetupDialog } from "./components/H264SetupDialog/H264SetupDialog";
import { LinkPopupDialog } from "./components/LinkPopupDialog/LinkPopupDialog";
import { MobileTabBar } from "./components/MobileTabBar/MobileTabBar";
import { NoAccountsPrompt } from "./components/NoAccountsPrompt/NoAccountsPrompt";
import { SettingsPanel } from "./components/SettingsPanel/SettingsPanel";
import { ShortcutHelpDialog } from "./components/ShortcutHelpDialog/ShortcutHelpDialog";
import { TabActionDialog } from "./components/TabActionDialog/TabActionDialog";
import { TopBar } from "./components/TopBar/TopBar";
import { UpdateDialog } from "./components/UpdateDialog/UpdateDialog";
import { WhatsNewDialog } from "./components/WhatsNewDialog/WhatsNewDialog";
import { WEBVIEW_SCRIPTS } from "./constants/ipc";
import { useAccounts } from "./hooks/useAccounts";
import { useAppBootstrap } from "./hooks/useAppBootstrap";
import { useAppLanguage } from "./hooks/useAppLanguage";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { useColumnNavigation } from "./hooks/useColumnNavigation";
import { useColumns } from "./hooks/useColumns";
import { useDialogState } from "./hooks/useDialogState";
import { useH264Setup } from "./hooks/useH264Setup";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useMobileSwipeBarSync } from "./hooks/useMobileSwipeBarSync";
import { usePendingDataDirectoryCleanup } from "./hooks/usePendingDataDirectoryCleanup";
import { usePlatformAttribute } from "./hooks/usePlatformAttribute";
import { usePopupWindowHandlers } from "./hooks/usePopupWindowHandlers";
import { useSettingsApplyHandlers } from "./hooks/useSettingsApplyHandlers";
import { useTheme } from "./hooks/useTheme";
import { useUiScale } from "./hooks/useUiScale";
import {
  useApiRateLimitReports,
  useColumnCrashRecovery,
  useColumnFocusClearsUnread,
  useNewPostsNotification,
  useOfficialSettingsBroadcast,
  useOfficialSettingsPopupReload,
  useWebviewScrollRelay,
} from "./hooks/useWebviewEvents";
import { useWhatsNew } from "./hooks/useWhatsNew";
import { installAndroidBackBridge } from "./lib/androidBackHandler";
import { resolveExtensionPageAccountId } from "./lib/extensionsSupport";
import { getHeaderHeight, getTopBarHeight } from "./lib/gridLayout";
import { reloadColumnOrRecreate } from "./services/columnReload";
import { evalInColumn } from "./services/columnWebview";
import { useAppStore } from "./store/useAppStore";

const App: React.FC = () => {
  const {
    loadSettings,
    isLoaded,
    accounts,
    globalSettings,
    updateGlobalSettings,
    updateAccount,
    topBarExpanded,
    setTopBarExpanded,
    replaceColumns,
    isMobile,
    setIsMobile,
    setProfileApiSupported,
    unreadCounts,
    setUnreadCount,
    clearUnreadCount,
    setApiRateLimit,
    apiRateLimits,
    settingsLoadNotice,
    dismissSettingsLoadNotice,
  } = useAppStore();
  const {
    columns,
    columnBounds,
    containerRef,
    scrollbarRef,
    restoreColumns,
    handleAddColumn,
    handleRemoveColumn,
    handleMoveColumnGroup,
    handleUpdateColumn,
    recalculateAllBounds,
    hideColumnWebviews,
    handleScrollbarScroll,
    activeColumnId,
    swipeState,
    selectColumn,
    setDialogOpen,
    recreateAllWebviews,
    recreateColumnWebview,
    recreateStaleColumns,
    loadPresetAndRecreateWebviews,
    replaceColumnsAndRecreateWebviews,
  } = useColumns();
  const {
    startAddAccount,
    removeAccount,
    pendingAccountName,
    submitAccountName,
    cancelAccountName,
    pendingRemoval,
    confirmRemoval,
    cancelRemoval,
    startReauth,
    accountNotice,
    dismissAccountNotice,
    retryPendingDataDirectoryDeletions,
  } = useAccounts(recreateAllWebviews);
  const {
    showAddColumn,
    setShowAddColumn,
    showAccountManager,
    setShowAccountManager,
    showAppSettings,
    setShowAppSettings,
    settingsColumnId,
    setSettingsColumnId,
    showLinkPopupDialog,
    setShowLinkPopupDialog,
    showOfficialSettingsDialog,
    setShowOfficialSettingsDialog,
    tabActionColumnId,
    setTabActionColumnId,
    showShortcutHelp,
    setShowShortcutHelp,
    dialogOpen,
  } = useDialogState();

  const topBarHeight = getTopBarHeight(topBarExpanded);

  const scrollbarWidth = useMemo(() => {
    const scrollLeft = scrollbarRef.current?.scrollLeft ?? 0;
    return Object.values(columnBounds).reduce(
      (max, b) => Math.max(max, b.x + b.width + scrollLeft),
      0,
    );
  }, [columnBounds, scrollbarRef]);

  // 起動時初期化（プラットフォーム検出→設定ロード→バージョン取得→カラム復元→
  // 表示サイズ適用）をまとめたフック。columnsRestored は起動時の更新チェックを
  // 復元完了後にゲートするために使う（UpdateDialog がカラムの裏に隠れるのを防ぐ）。
  // アプリUI倍率（<html> の font-size と rootFontPx）を適用する。effect は宣言順に実行されるため、
  // useAppBootstrap の復元 effect より前に置き、復元時点で rootFontPx が確定済みであるようにする。
  // isMobile は初回 effect で確定済みの state を受け取り、変わったら再評価される。
  const uiScaleFactor = useUiScale(globalSettings.uiScale ?? "auto", isMobile);
  // CSS のプラットフォーム別スタイル用に <html> へ data-platform を付与する。
  usePlatformAttribute(isMobile);
  // Android の戻る操作をネイティブ（MainActivity）から問い合わせられるよう入口を公開する。
  useEffect(() => {
    if (isMobile) installAndroidBackBridge();
  }, [isMobile]);

  const { columnsRestored, appVersion } = useAppBootstrap({
    setIsMobile,
    setProfileApiSupported,
    loadSettings,
    isLoaded,
    // topBarHeight は描画時に計算されるため、倍率適用前の値になり得る。復元時に取り直す。
    restoreColumns: () => restoreColumns(getTopBarHeight(topBarExpanded)),
    topBarHeight,
    columns,
    columnScale: globalSettings.columnScale,
  });
  // 起動時（カラム復元後）に、削除できずに残っているデータフォルダを削除する
  usePendingDataDirectoryCleanup(
    columnsRestored,
    retryPendingDataDirectoryDeletions,
  );
  const updater = useAppUpdater(isMobile, columnsRestored);
  const whatsNew = useWhatsNew(columnsRestored);
  const handleOpenReleasePage = useCallback(() => {
    openReleasePage().catch(logError("App:openReleasePage"));
  }, []);
  const h264Setup = useH264Setup(columnsRestored);
  // 設定画面の Linux 向け動画再生セクションの表示条件
  const isLinux = useMemo(() => {
    try {
      return !isMobile && platform() === "linux";
    } catch {
      return false;
    }
  }, [isMobile]);
  // 起動時に読み込んだハードウェアデコード設定。設定変更後も再起動までは「再起動後に反映」を出すため保持する
  const [
    startupHardwareVideoDecodeEnabled,
    setStartupHardwareVideoDecodeEnabled,
  ] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isLoaded) return;
    setStartupHardwareVideoDecodeEnabled(
      (prev) => prev ?? globalSettings.hardwareVideoDecodeEnabled,
    );
  }, [isLoaded, globalSettings.hardwareVideoDecodeEnabled]);
  // APIレート制限ポップオーバーの開閉状態（カラムWebView退避判定の anyDialogOpen に含めるため）
  const [apiRateLimitPopoverOpen, setApiRateLimitPopoverOpen] = useState(false);

  // 本体UIのテーマを data-theme 属性へ反映する。戻り値（解決済みテーマ）は
  // モバイルスワイプバーのネイティブオーバーレイ同期にも再利用する（matchMedia 購読の重複を避ける）。
  const resolvedTheme = useTheme(globalSettings.theme);
  useAppLanguage(globalSettings.language);
  const { t } = useTranslation();

  // WebView 内の横ホイール → スクロールバー追従、新着カウント → バッジ・デスクトップ通知
  useApiRateLimitReports(setApiRateLimit);
  useColumnCrashRecovery(recreateColumnWebview);
  useColumnFocusClearsUnread(clearUnreadCount);
  useNewPostsNotification(setUnreadCount);
  useOfficialSettingsBroadcast();
  useOfficialSettingsPopupReload(recreateAllWebviews);
  useWebviewScrollRelay(scrollbarRef);

  // カラム削除の確認ダイアログ。id のみ保持し、対象カラムは都度 columns から導出する
  const [pendingColumnRemovalId, setPendingColumnRemovalId] = useState<
    string | null
  >(null);
  const requestColumnRemoval = useCallback((columnId: string) => {
    setPendingColumnRemovalId(columnId);
  }, []);
  const cancelColumnRemoval = useCallback(() => {
    setPendingColumnRemovalId(null);
  }, []);
  const confirmColumnRemoval = useCallback(() => {
    const id = pendingColumnRemovalId;
    setPendingColumnRemovalId(null);
    if (id) void handleRemoveColumn(id);
  }, [pendingColumnRemovalId, handleRemoveColumn]);
  const pendingColumnRemoval = pendingColumnRemovalId
    ? columns.find((c) => c.id === pendingColumnRemovalId)
    : undefined;

  const handleOpenLinkPopup = useCallback(() => {
    setShowLinkPopupDialog(true);
  }, [setShowLinkPopupDialog]);

  // リンクポップアップ・公式設定ポップアップ・投稿ウィンドウの起動処理をまとめたフック。
  const {
    handleSubmitLinkPopup,
    handleOpenOfficialSettings,
    handleSubmitOfficialSettings,
    handleComposeTweet,
  } = usePopupWindowHandlers({
    accounts,
    defaultAccountId: globalSettings.defaultAccountId,
    setShowLinkPopupDialog,
    setShowAppSettings,
    setShowOfficialSettingsDialog,
  });

  // ダイアログ表示中は列WebViewをオフスクリーンへ退避（native WebViewはz-indexを無視するため）
  // 更新ポップアップ・アカウント名入力ダイアログも同様に退避対象に含める。
  const anyDialogOpen =
    dialogOpen ||
    !!updater.available ||
    !!whatsNew.selection ||
    h264Setup.isDialogOpen ||
    !!pendingAccountName ||
    !!pendingRemoval ||
    !!pendingColumnRemoval ||
    !!accountNotice ||
    !!settingsLoadNotice ||
    apiRateLimitPopoverOpen;

  // TopBar の開閉で高さが変わったら、DOM 反映直後（描画前）にカラム WebView を追従させる。
  // ダイアログ表示中（WebView 退避中）は閉じたときの復元（anyDialogOpen effect）に任せる。
  // StrictMode の effect 二重実行でもずれないよう、前回値を ref に保持し値が変わったときだけ実行する。
  const prevTopBarExpandedRef = useRef(topBarExpanded);
  useLayoutEffect(() => {
    if (prevTopBarExpandedRef.current === topBarExpanded) return;
    prevTopBarExpandedRef.current = topBarExpanded;
    if (anyDialogOpen) return;
    recalculateAllBounds();
    // topBarExpanded 変化時のみ実行する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topBarExpanded]);

  // モバイルスワイプバー（ネイティブオーバーレイ）の状態を Kotlin 側へ同期するフック。
  // (a)(b)(c)(e) の反映タイミングはフック内部に移した。(d)（ダイアログ開閉時の反映）は
  // 下の anyDialogOpen effect から syncMobileSwipeBar を呼ぶ形のまま残す。
  const syncMobileSwipeBar = useMobileSwipeBarSync({
    isMobile,
    columnsRestored,
    globalSettings,
    anyDialogOpen,
    resolvedTheme,
  });

  useEffect(() => {
    setDialogOpen(anyDialogOpen);
    if (anyDialogOpen) {
      hideColumnWebviews();
    } else {
      recalculateAllBounds();
    }
    // (d) ダイアログ開閉時: 開いていれば visible=false になる（syncMobileSwipeBar 内で判定）
    syncMobileSwipeBar();
    // anyDialogOpen 変化時のみ退避/復元する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyDialogOpen]);

  // アプリUI倍率が変わったら、rem 由来の高さ（TopBar 等）が変わるので全カラムの bounds を取り直す。
  // 初回（前回値と同じ）・復元前・ダイアログ表示中（閉じたときの復元に任せる）は何もしない。
  const prevUiScaleFactorRef = useRef(uiScaleFactor);
  useEffect(() => {
    if (prevUiScaleFactorRef.current === uiScaleFactor) return;
    prevUiScaleFactorRef.current = uiScaleFactor;
    if (!columnsRestored || anyDialogOpen) return;
    recalculateAllBounds();
    syncMobileSwipeBar();
    // 倍率変化時のみ実行する（他の依存で再実行させない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiScaleFactor]);

  const handleToggleTopBar = useCallback(() => {
    setTopBarExpanded(!topBarExpanded);
  }, [topBarExpanded, setTopBarExpanded]);

  // カラムへのジャンプ・手動更新（先頭スクロール＋リロード）をまとめたフック。
  const {
    handleJumpToColumn,
    jumpToColumnWhenReady,
    handleJumpToColumnByIndex,
    handleReload,
    handleReloadFocusedColumn,
    handleReloadAll,
    handleDoubleTapColumn,
  } = useColumnNavigation({
    columns,
    columnBounds,
    scrollbarRef,
    dialogOpen,
    recreateColumnWebview,
  });

  const handleOpenAddColumnDialog = useCallback(() => {
    setShowAddColumn(true);
  }, [setShowAddColumn]);

  const handleOpenAccountManager = useCallback(() => {
    setShowAccountManager(true);
  }, [setShowAccountManager]);

  const handleOpenAppSettings = useCallback(() => {
    setShowAppSettings(true);
  }, [setShowAppSettings]);

  const handleToggleShortcutHelp = useCallback(() => {
    setShowShortcutHelp(true);
  }, [setShowShortcutHelp]);

  const handleReloadPage = useCallback(
    async (columnId: string) => {
      // デスクトップ（特に Linux）では WebProcess クラッシュで location.reload が
      // 効かない白画面に陥るため、WebView 自体を作り直して復旧する。
      // モバイル（Android ネイティブ WebView）は通常ページ再読み込みで十分だが、
      // location.reload は構築時の init script を再実行するため、埋め込み設定が
      // 変わっている（stale）場合と、描画プロセスの異常終了で WebView を失った
      // カラム（eval の宛先が無い）は WebView を再構築する。
      if (useAppStore.getState().isMobile) {
        await reloadColumnOrRecreate(
          columnId,
          WEBVIEW_SCRIPTS.RELOAD_PAGE,
          recreateColumnWebview,
        );
      } else {
        await recreateColumnWebview(columnId);
      }
    },
    [recreateColumnWebview],
  );

  // 拡張機能の追加・削除・有効無効の変更後に全カラムを再読込する。
  // 拡張機能は次のナビゲーションから効くため、スクロール先頭＋更新ではなくページ自体を再読込する。
  // 再読込の送信中に重ねて呼ばれても二重には送らない。
  const extensionsReloadingRef = useRef(false);
  const handleExtensionsChanged = useCallback(async () => {
    if (extensionsReloadingRef.current) return;
    extensionsReloadingRef.current = true;
    try {
      const { columns: currentColumns } = useAppStore.getState();
      await Promise.all(
        currentColumns.map((col) =>
          evalInColumn(col.id, WEBVIEW_SCRIPTS.RELOAD_PAGE),
        ),
      );
    } finally {
      extensionsReloadingRef.current = false;
    }
  }, []);

  // 拡張機能のポップアップ / オプションを開くアカウント（アクティブカラム → 先頭カラム）
  const extensionPageAccountId = useMemo(() => {
    const knownAccountIds = new Set(accounts.map((a) => a.id));
    const sortedColumns = sortByOrder(columns).filter((col) =>
      knownAccountIds.has(col.accountId),
    );
    const activeAccountId =
      sortedColumns.find((col) => col.id === activeColumnId)?.accountId ?? null;
    return resolveExtensionPageAccountId(
      activeAccountId,
      sortedColumns.map((col) => col.accountId),
    );
  }, [accounts, columns, activeColumnId]);

  // カラム個別設定・全体設定の「適用」処理をまとめたフック。
  const { handleApplySettings, handleApplyGlobalSettings } =
    useSettingsApplyHandlers({
      handleUpdateColumn,
      setSettingsColumnId,
      updateGlobalSettings,
      recreateColumnWebview,
      recreateStaleColumns,
    });

  const linkPopupDefaultAccountId =
    globalSettings.defaultAccountId ?? accounts[0]?.id ?? "";

  const handleTabAction = useCallback(
    async (columnId: string) => {
      await hideColumnWebviews();
      setTabActionColumnId(columnId);
    },
    [hideColumnWebviews, setTabActionColumnId],
  );

  useKeyboardShortcuts({
    onComposeTweet: handleComposeTweet,
    onOpenLinkPopup: handleOpenLinkPopup,
    onAddColumn: handleOpenAddColumnDialog,
    onAccountManager: handleOpenAccountManager,
    onAppSettings: handleOpenAppSettings,
    onToggleTopBar: handleToggleTopBar,
    onJumpToColumn: handleJumpToColumnByIndex,
    onReloadColumn: handleReloadFocusedColumn,
    onToggleHelp: handleToggleShortcutHelp,
    disabled: dialogOpen,
  });

  const handleSetDefaultAccount = useCallback(
    (id: string) => {
      updateGlobalSettings({ defaultAccountId: id });
    },
    [updateGlobalSettings],
  );

  const handleCloseLinkPopup = useCallback(() => {
    setShowLinkPopupDialog(false);
  }, [setShowLinkPopupDialog]);

  const handleCloseOfficialSettings = useCallback(() => {
    setShowOfficialSettingsDialog(false);
  }, [setShowOfficialSettingsDialog]);

  const handleCancelAddColumn = useCallback(() => {
    setShowAddColumn(false);
  }, [setShowAddColumn]);

  const handleCloseAccountManager = useCallback(() => {
    setShowAccountManager(false);
  }, [setShowAccountManager]);

  const handleCloseAppSettings = useCallback(() => {
    setShowAppSettings(false);
  }, [setShowAppSettings]);

  const handleCloseShortcutHelp = useCallback(() => {
    setShowShortcutHelp(false);
  }, [setShowShortcutHelp]);

  const handleCloseColumnSettings = useCallback(() => {
    setSettingsColumnId(null);
  }, [setSettingsColumnId]);

  const handleCloseTabAction = useCallback(() => {
    setTabActionColumnId(null);
  }, [setTabActionColumnId]);

  const handleAddColumnConfirmed = useCallback(
    (column: Column) => {
      const added = handleAddColumn(column);
      setShowAddColumn(false);
      // デスクトップでは追加成功後に新カラムへ横スクロールする（mobile は追加時にアクティブ化済み）
      void added.then((ok) => {
        if (ok && !useAppStore.getState().isMobile) {
          jumpToColumnWhenReady(column.id);
        }
      });
    },
    [handleAddColumn, setShowAddColumn, jumpToColumnWhenReady],
  );

  const handleOpenAccountManagerFromNoAccounts = useCallback(() => {
    setShowAddColumn(false);
    setShowAccountManager(true);
  }, [setShowAddColumn, setShowAccountManager]);

  const handleApplyLayout = useCallback(
    (updatedColumns: Column[]) => {
      replaceColumns(updatedColumns);
      recalculateAllBounds();
    },
    [replaceColumns, recalculateAllBounds],
  );

  const handleApplyColumnDefaults = useCallback(
    (patch: Partial<Column["settings"]>) => {
      replaceColumns(
        columns.map((col) => ({
          ...col,
          settings: { ...col.settings, ...patch },
        })),
      );
      void recreateStaleColumns();
    },
    [columns, replaceColumns, recreateStaleColumns],
  );

  const handleExtensionsChangedVoid = useCallback(() => {
    void handleExtensionsChanged();
  }, [handleExtensionsChanged]);

  const settingsColumn = settingsColumnId
    ? columns.find((c) => c.id === settingsColumnId)
    : undefined;
  const tabActionColumn = tabActionColumnId
    ? columns.find((c) => c.id === tabActionColumnId)
    : undefined;

  const removeColumnLabel = (target: Column) =>
    isMobile
      ? getColumnLabel(target, t)
      : columnDisplayName(target, accounts, t);

  if (!isLoaded) {
    return (
      <div className={styles.loading} role="status">
        <span>{t("messages:app.loading")}</span>
      </div>
    );
  }

  return (
    <div className={styles.app}>
      {!isMobile && (
        <TopBar
          columns={columns}
          accounts={accounts}
          expanded={topBarExpanded}
          onToggleExpand={handleToggleTopBar}
          onAddColumn={handleOpenAddColumnDialog}
          onAccountManager={handleOpenAccountManager}
          onAppSettings={handleOpenAppSettings}
          onReloadAll={handleReloadAll}
          onComposeTweet={handleComposeTweet}
          onOpenLinkPopup={handleOpenLinkPopup}
          onJumpToColumn={handleJumpToColumn}
          onClose={requestColumnRemoval}
          onReorderColumnGroup={handleMoveColumnGroup}
          apiRateLimitMonitorEnabled={globalSettings.apiRateLimitMonitorEnabled}
          apiRateLimits={apiRateLimits}
          onApiRateLimitPopoverOpenChange={setApiRateLimitPopoverOpen}
        />
      )}
      {isMobile && (
        <MobileTabBar
          columns={columns}
          accounts={accounts}
          activeColumnId={activeColumnId}
          onSelectColumn={selectColumn}
          onAddColumn={handleOpenAddColumnDialog}
          onAccountManager={handleOpenAccountManager}
          onAppSettings={handleOpenAppSettings}
          onOpenLinkPopup={handleOpenLinkPopup}
          onComposeTweet={handleComposeTweet}
          onTabAction={handleTabAction}
          onDoubleTapColumn={handleDoubleTapColumn}
          swipeState={swipeState}
          apiRateLimitMonitorEnabled={globalSettings.apiRateLimitMonitorEnabled}
          apiRateLimits={apiRateLimits}
          onApiRateLimitPopoverOpenChange={setApiRateLimitPopoverOpen}
        />
      )}
      <div className={styles.appContent} ref={containerRef}>
        {columns.map((column) => {
          if (isMobile) return null;
          const account = accounts.find((a) => a.id === column.accountId);
          const bounds = columnBounds[column.id];
          if (!bounds) return null;
          if (!isExternalColumn(column) && !account) return null;
          return (
            <div
              key={column.id}
              className={styles.columnHeaderWrapper}
              style={{
                left: bounds.x,
                top: bounds.y - getHeaderHeight() - topBarHeight,
                width: bounds.width,
              }}
            >
              <ColumnHeader
                column={column}
                account={account}
                onReload={handleReload}
                onReloadPage={handleReloadPage}
                onScrollTop={handleDoubleTapColumn}
                onSettings={setSettingsColumnId}
                onClose={requestColumnRemoval}
                unreadCount={unreadCounts[column.id] ?? 0}
                onClearUnread={clearUnreadCount}
              />
            </div>
          );
        })}

        <div className={styles.webviewArea} />

        <div
          className={styles.bottomScrollbar}
          ref={scrollbarRef}
          onScroll={handleScrollbarScroll}
        >
          <div
            className={styles.bottomScrollbarInner}
            style={{ width: scrollbarWidth }}
          />
        </div>
      </div>

      {showLinkPopupDialog && (
        <LinkPopupDialog
          accounts={accounts}
          defaultAccountId={linkPopupDefaultAccountId}
          onSubmit={handleSubmitLinkPopup}
          onClose={handleCloseLinkPopup}
        />
      )}

      {showOfficialSettingsDialog && (
        <LinkPopupDialog
          accounts={accounts}
          defaultAccountId={linkPopupDefaultAccountId}
          fixedUrl="https://x.com/settings"
          title={t("messages:app.officialSettingsTitle")}
          onSubmit={handleSubmitOfficialSettings}
          onClose={handleCloseOfficialSettings}
        />
      )}

      {showAddColumn && accounts.length > 0 && (
        <AddColumnDialog
          accounts={accounts}
          globalSettings={globalSettings}
          existingColumns={columns}
          onAdd={handleAddColumnConfirmed}
          onCancel={handleCancelAddColumn}
        />
      )}

      {showAddColumn && accounts.length === 0 && (
        <NoAccountsPrompt
          onOpenAccountManager={handleOpenAccountManagerFromNoAccounts}
        />
      )}

      {showAccountManager && (
        <AccountManager
          accounts={accounts}
          defaultAccountId={globalSettings.defaultAccountId}
          onAddAccount={startAddAccount}
          onRemoveAccount={removeAccount}
          onSetDefault={handleSetDefaultAccount}
          onUpdateAccount={updateAccount}
          onClose={handleCloseAccountManager}
          onReauthAccount={startReauth}
        />
      )}

      {pendingAccountName && (
        <AccountNameDialog
          defaultValue={pendingAccountName.defaultValue}
          title={t("messages:app.accountNameTitle")}
          onSubmit={submitAccountName}
          onCancel={cancelAccountName}
        />
      )}

      {pendingRemoval && (
        <ConfirmDialog
          variant="danger"
          title={t("messages:app.removeAccount.title")}
          message={t("messages:app.removeAccount.message", {
            label: pendingRemoval.label,
          })}
          confirmLabel={t("messages:app.removeAccount.confirm")}
          onConfirm={confirmRemoval}
          onCancel={cancelRemoval}
        />
      )}

      {pendingColumnRemoval && (
        <ConfirmDialog
          variant="danger"
          title={t("messages:app.removeColumn.title")}
          message={
            isExternalColumn(pendingColumnRemoval)
              ? t("messages:app.removeColumn.messageExternal", {
                  label: removeColumnLabel(pendingColumnRemoval),
                })
              : t("messages:app.removeColumn.message", {
                  label: removeColumnLabel(pendingColumnRemoval),
                })
          }
          confirmLabel={t("messages:app.removeColumn.confirm")}
          onConfirm={confirmColumnRemoval}
          onCancel={cancelColumnRemoval}
        />
      )}

      {accountNotice && (
        <ConfirmDialog
          singleButton
          title={accountNotice.title}
          message={accountNotice.message}
          confirmLabel="OK"
          onConfirm={dismissAccountNotice}
          onCancel={dismissAccountNotice}
        />
      )}

      {settingsLoadNotice && (
        <ConfirmDialog
          singleButton
          title={t("messages:app.settingsLoadFailedTitle")}
          message={settingsLoadNotice}
          confirmLabel="OK"
          onConfirm={dismissSettingsLoadNotice}
          onCancel={dismissSettingsLoadNotice}
        />
      )}

      {showAppSettings && (
        <AppSettingsPanel
          settings={globalSettings}
          columns={columns}
          accounts={accounts}
          onApply={handleApplyGlobalSettings}
          onApplyLayout={handleApplyLayout}
          onApplyColumnDefaults={handleApplyColumnDefaults}
          onReloadAllWebviews={recreateAllWebviews}
          onLoadPreset={loadPresetAndRecreateWebviews}
          onReplaceColumnsAndRecreate={replaceColumnsAndRecreateWebviews}
          onExtensionsChanged={handleExtensionsChangedVoid}
          extensionPageAccountId={extensionPageAccountId}
          appVersion={appVersion}
          updateChecking={updater.checking}
          updateManualResult={updater.manualResult}
          onCheckUpdate={updater.checkManually}
          onOpenOfficialSettings={handleOpenOfficialSettings}
          onClose={handleCloseAppSettings}
          pendingDataDirectoryDeletionCount={
            globalSettings.pendingDataDirectoryDeletions.length
          }
          onRetryDataDirectoryDeletion={retryPendingDataDirectoryDeletions}
          isLinux={isLinux}
          startupHardwareVideoDecodeEnabled={
            startupHardwareVideoDecodeEnabled ?? undefined
          }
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
      )}

      {settingsColumn && (
        <SettingsPanel
          column={settingsColumn}
          onApply={handleApplySettings}
          onClose={handleCloseColumnSettings}
          onReload={handleReload}
          isMobile={isMobile}
        />
      )}

      {tabActionColumn && (
        <TabActionDialog
          columnLabel={getColumnLabel(tabActionColumn, t)}
          onReload={() => {
            setTabActionColumnId(null);
            handleReloadPage(tabActionColumn.id);
          }}
          onSettings={() => {
            setTabActionColumnId(null);
            setSettingsColumnId(tabActionColumn.id);
          }}
          onRemove={() => {
            setTabActionColumnId(null);
            requestColumnRemoval(tabActionColumn.id);
          }}
          onClose={handleCloseTabAction}
        />
      )}

      {updater.available && (
        <UpdateDialog
          update={updater.available}
          installing={updater.installing}
          progress={updater.progress}
          installError={updater.installError}
          onInstall={updater.install}
          onLater={updater.dismiss}
        />
      )}

      {whatsNew.selection && (
        <WhatsNewDialog
          entries={whatsNew.selection.entries}
          hasMore={whatsNew.selection.hasMore}
          onOpenReleasePage={handleOpenReleasePage}
          onClose={whatsNew.dismiss}
        />
      )}

      {h264Setup.isDialogOpen && (
        <H264SetupDialog
          downloadState={h264Setup.downloadState}
          downloadError={h264Setup.downloadError}
          relaunchError={h264Setup.relaunchError}
          onDownload={h264Setup.download}
          onDismiss={h264Setup.dismiss}
          onClose={h264Setup.close}
          onRelaunch={h264Setup.relaunchApp}
        />
      )}

      {showShortcutHelp && (
        <ShortcutHelpDialog onClose={handleCloseShortcutHelp} />
      )}
    </div>
  );
};

export default App;
