// App のダイアログ開閉ハンドラ（useDialogState の setter を包むだけの安定したコールバック群）
import { useCallback } from "react";
import type { DialogState } from "@/hooks/useDialogState";

function useOpenHandlers(dialogs: DialogState) {
  const {
    setShowLinkPopupDialog,
    setShowAddColumn,
    setShowAccountManager,
    setShowAppSettings,
    setShowShortcutHelp,
  } = dialogs;
  const handleOpenLinkPopup = useCallback(() => {
    setShowLinkPopupDialog(true);
  }, [setShowLinkPopupDialog]);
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
  const handleOpenAccountManagerFromNoAccounts = useCallback(() => {
    setShowAddColumn(false);
    setShowAccountManager(true);
  }, [setShowAddColumn, setShowAccountManager]);
  return {
    handleOpenLinkPopup,
    handleOpenAddColumnDialog,
    handleOpenAccountManager,
    handleOpenAppSettings,
    handleToggleShortcutHelp,
    handleOpenAccountManagerFromNoAccounts,
  };
}

function useCloseHandlers(dialogs: DialogState) {
  const {
    setShowLinkPopupDialog,
    setShowOfficialSettingsDialog,
    setShowAddColumn,
    setShowAccountManager,
    setShowAppSettings,
    setShowShortcutHelp,
    setSettingsColumnId,
    setTabActionColumnId,
  } = dialogs;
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
  return {
    handleCloseLinkPopup,
    handleCloseOfficialSettings,
    handleCancelAddColumn,
    handleCloseAccountManager,
    handleCloseAppSettings,
    handleCloseShortcutHelp,
    handleCloseColumnSettings,
    handleCloseTabAction,
  };
}

/** ダイアログを開く・閉じるハンドラ。effect を持たないため App 内の呼び出し位置に制約は無い */
export function useAppDialogHandlers(dialogs: DialogState) {
  return { ...useOpenHandlers(dialogs), ...useCloseHandlers(dialogs) };
}

export type AppDialogHandlers = ReturnType<typeof useAppDialogHandlers>;
