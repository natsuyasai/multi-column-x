// src/components/AppPrimaryDialogs/AppPrimaryDialogs.tsx
// App 直下で出す操作系ダイアログ（リンクのポップアップ・公式設定・カラム追加・アカウント管理）と、
// それに続く確認・通知系ダイアログ（AppConfirmDialogs）をまとめる。
// 状態を持たない表示専用コンポーネント。
import React from "react";
import { useTranslation } from "react-i18next";
import { AccountManager } from "@/components/AccountManager/AccountManager";
import { AddColumnDialog } from "@/components/AddColumnDialog/AddColumnDialog";
import { AppConfirmDialogs } from "@/components/AppConfirmDialogs/AppConfirmDialogs";
import { LinkPopupDialog } from "@/components/LinkPopupDialog/LinkPopupDialog";
import { NoAccountsPrompt } from "@/components/NoAccountsPrompt/NoAccountsPrompt";
import { columnDisplayName } from "@/components/TopBar/columnDisplay";
import type {
  AccountsController,
  AppStoreState,
} from "@/hooks/appControllerTypes";
import type { AppColumnActions } from "@/hooks/useAppColumnActions";
import type { AppDialogHandlers } from "@/hooks/useAppDialogHandlers";
import type { DialogState } from "@/hooks/useDialogState";
import type { usePendingColumnRemoval } from "@/hooks/usePendingColumnRemoval";
import type { usePopupWindowHandlers } from "@/hooks/usePopupWindowHandlers";
import { getColumnLabel } from "@/types";
import type { Column } from "@/types";

interface AppPrimaryDialogsProps {
  store: Pick<
    AppStoreState,
    | "accounts"
    | "globalSettings"
    | "updateAccount"
    | "isMobile"
    | "settingsLoadNotice"
    | "dismissSettingsLoadNotice"
  >;
  columns: Column[];
  dialogs: Pick<
    DialogState,
    | "showLinkPopupDialog"
    | "showOfficialSettingsDialog"
    | "showAddColumn"
    | "showAccountManager"
  >;
  dialogHandlers: Pick<
    AppDialogHandlers,
    | "handleCloseLinkPopup"
    | "handleCloseOfficialSettings"
    | "handleCancelAddColumn"
    | "handleOpenAccountManagerFromNoAccounts"
    | "handleCloseAccountManager"
  >;
  popup: Pick<
    ReturnType<typeof usePopupWindowHandlers>,
    "handleSubmitLinkPopup" | "handleSubmitOfficialSettings"
  >;
  accountsApi: AccountsController;
  columnRemoval: ReturnType<typeof usePendingColumnRemoval>;
  actions: Pick<
    AppColumnActions,
    "handleAddColumnConfirmed" | "handleSetDefaultAccount"
  >;
}

export const AppPrimaryDialogs: React.FC<AppPrimaryDialogsProps> = ({
  store,
  columns,
  dialogs,
  dialogHandlers,
  popup,
  accountsApi,
  columnRemoval,
  actions,
}) => {
  const { t } = useTranslation();
  const { accounts, globalSettings, isMobile } = store;
  const linkPopupDefaultAccountId =
    globalSettings.defaultAccountId ?? accounts[0]?.id ?? "";
  const removeColumnLabel = (target: Column) =>
    isMobile
      ? getColumnLabel(target, t)
      : columnDisplayName(target, accounts, t);
  return (
    <>
      {dialogs.showLinkPopupDialog && (
        <LinkPopupDialog
          accounts={accounts}
          defaultAccountId={linkPopupDefaultAccountId}
          onSubmit={popup.handleSubmitLinkPopup}
          onClose={dialogHandlers.handleCloseLinkPopup}
        />
      )}

      {dialogs.showOfficialSettingsDialog && (
        <LinkPopupDialog
          accounts={accounts}
          defaultAccountId={linkPopupDefaultAccountId}
          fixedUrl="https://x.com/settings"
          title={t("messages:app.officialSettingsTitle")}
          onSubmit={popup.handleSubmitOfficialSettings}
          onClose={dialogHandlers.handleCloseOfficialSettings}
        />
      )}

      {dialogs.showAddColumn && accounts.length > 0 && (
        <AddColumnDialog
          accounts={accounts}
          globalSettings={globalSettings}
          existingColumns={columns}
          onAdd={actions.handleAddColumnConfirmed}
          onCancel={dialogHandlers.handleCancelAddColumn}
        />
      )}

      {dialogs.showAddColumn && accounts.length === 0 && (
        <NoAccountsPrompt
          onOpenAccountManager={
            dialogHandlers.handleOpenAccountManagerFromNoAccounts
          }
          onClose={dialogHandlers.handleCancelAddColumn}
        />
      )}

      {dialogs.showAccountManager && (
        <AccountManager
          accounts={accounts}
          defaultAccountId={globalSettings.defaultAccountId}
          onAddAccount={accountsApi.startAddAccount}
          onRemoveAccount={accountsApi.removeAccount}
          onSetDefault={actions.handleSetDefaultAccount}
          onUpdateAccount={store.updateAccount}
          onClose={dialogHandlers.handleCloseAccountManager}
          onReauthAccount={accountsApi.startReauth}
        />
      )}

      <AppConfirmDialogs
        pendingAccountName={accountsApi.pendingAccountName}
        onSubmitAccountName={accountsApi.submitAccountName}
        onCancelAccountName={accountsApi.cancelAccountName}
        pendingRemoval={accountsApi.pendingRemoval}
        onConfirmRemoval={accountsApi.confirmRemoval}
        onCancelRemoval={accountsApi.cancelRemoval}
        pendingColumnRemoval={columnRemoval.pendingColumnRemoval}
        getColumnRemovalLabel={removeColumnLabel}
        onConfirmColumnRemoval={columnRemoval.confirmColumnRemoval}
        onCancelColumnRemoval={columnRemoval.cancelColumnRemoval}
        accountNotice={accountsApi.accountNotice}
        onDismissAccountNotice={accountsApi.dismissAccountNotice}
        settingsLoadNotice={store.settingsLoadNotice}
        onDismissSettingsLoadNotice={store.dismissSettingsLoadNotice}
      />
    </>
  );
};
