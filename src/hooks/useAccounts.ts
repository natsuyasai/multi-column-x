// src/hooks/useAccounts.ts
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import i18n from "@/i18n";
import { IPC_COMMANDS } from "../constants/ipc";
import { logError } from "../lib/log";
import { useAppStore } from "../store/useAppStore";
import { useAccountNoticeReceiver } from "./accountNoticeChannel";
import {
  reauthOnDesktop,
  reauthOnMobile,
  type ReauthDeps,
} from "./accountWindowFlows";
import { useAccountAddition } from "./useAccountAddition";
import { useAccountRemoval } from "./useAccountRemoval";

// アカウント関連の通知（再認証結果・削除失敗など）を表す状態。
// タイトルは通知の種類によって切り替える（例: 再認証系は「再認証」、
// データフォルダ削除失敗は「アカウントの削除」）。
export interface AccountNotice {
  title: string;
  message: string;
}

// ログイン完了後、アカウント名の入力待ちであることを表す状態。
// AccountNameDialog はこの値の有無で表示・非表示を切り替える。
export interface PendingAccountName {
  accountId: string;
  dataDirectory: string;
  windowLabel: string;
  defaultValue: string;
  /** 追加時に取得できた X ユーザー ID。バックアップ復元の自動候補に使う */
  xUserId?: string;
}

// アカウント削除の確認待ちであることを表す状態。
// ConfirmDialog はこの値の有無で表示・非表示を切り替える。
export interface PendingAccountRemoval {
  id: string;
  label: string;
  dataDirectory: string;
}

export function useAccounts(reloadAllWebviews?: () => void | Promise<void>) {
  const {
    accounts,
    columns,
    addAccount,
    removeAccount,
    removeColumnsByAccount,
    addPendingDataDirectoryDeletion,
    setPendingDataDirectoryDeletions,
    updateAccount,
    isMobile,
  } = useAppStore(
    useShallow((s) => ({
      accounts: s.accounts,
      columns: s.columns,
      addAccount: s.addAccount,
      removeAccount: s.removeAccount,
      removeColumnsByAccount: s.removeColumnsByAccount,
      addPendingDataDirectoryDeletion: s.addPendingDataDirectoryDeletion,
      setPendingDataDirectoryDeletions: s.setPendingDataDirectoryDeletions,
      updateAccount: s.updateAccount,
      isMobile: s.isMobile,
    })),
  );
  const isAddingRef = useRef(false);
  const isReauthingRef = useRef(false);
  const [pendingAccountName, setPendingAccountName] =
    useState<PendingAccountName | null>(null);
  const [pendingRemoval, setPendingRemoval] =
    useState<PendingAccountRemoval | null>(null);
  const [accountNotice, setAccountNotice] = useState<AccountNotice | null>(
    null,
  );

  const { submitAccountName, cancelAccountName, startAddAccount } =
    useAccountAddition({
      isAddingRef,
      isMobile,
      pendingAccountName,
      setPendingAccountName,
      addAccount,
    });

  const dismissAccountNotice = useCallback(() => {
    setAccountNotice(null);
  }, []);

  // 追加・カラム作成・ポップアップの失敗を accountNotice に表示する
  useAccountNoticeReceiver(setAccountNotice);

  const startReauth = useCallback(
    async (accountId: string) => {
      // バックアップ復元中は再認証を始めない（復元の置換と競合するため）
      if (isReauthingRef.current || useAppStore.getState().restoreInProgress)
        return;
      const account = accounts.find((a) => a.id === accountId);
      if (!account) return;

      isReauthingRef.current = true;

      const showReauthNotice = (message: string) =>
        setAccountNotice({
          title: i18n.t("accounts:notice.reauthTitle"),
          message,
        });

      const deleteDataDirectory = async (dataDirectory: string) => {
        try {
          await invoke(IPC_COMMANDS.DELETE_ACCOUNT_DATA, { dataDirectory });
        } catch (e) {
          logError("startReauth:deleteAccountData")(e);
          addPendingDataDirectoryDeletion(dataDirectory);
        }
      };

      const deps: ReauthDeps = {
        updateAccount,
        reloadAllWebviews,
        showReauthNotice,
        deleteDataDirectory,
      };

      try {
        if (isMobile) {
          await reauthOnMobile(account, deps);
        } else {
          await reauthOnDesktop(account, deps);
        }
      } catch (e) {
        // mobile: Kotlin 側で不一致と判定された場合は Rust が "account-mismatch" で reject する。
        // それ以外（cancelled/timeout、desktop のウィンドウclose）はエラー表示不要。
        if (isMobile && String(e).includes("account-mismatch")) {
          showReauthNotice(i18n.t("accounts:notice.reauthMismatch"));
        }
      } finally {
        isReauthingRef.current = false;
      }
    },
    [
      accounts,
      isMobile,
      reloadAllWebviews,
      updateAccount,
      addPendingDataDirectoryDeletion,
    ],
  );

  const {
    requestRemoveAccount,
    confirmRemoval,
    retryPendingDataDirectoryDeletions,
    cancelRemoval,
  } = useAccountRemoval({
    accounts,
    columns,
    pendingRemoval,
    setPendingRemoval,
    setAccountNotice,
    removeAccount,
    removeColumnsByAccount,
    addPendingDataDirectoryDeletion,
    setPendingDataDirectoryDeletions,
  });

  return {
    accounts,
    startAddAccount,
    removeAccount: requestRemoveAccount,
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
  };
}
