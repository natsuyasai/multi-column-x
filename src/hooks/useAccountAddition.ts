// src/hooks/useAccountAddition.ts
// アカウントの追加（ログインウィンドウ → アカウント名入力 → 登録）。useAccounts の内部フック
import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import i18n from "@/i18n";
import { logError } from "@/lib/log";
import { useAppStore } from "@/store/useAppStore";
import type { Account } from "@/types";
import { showAccountNotice } from "./accountNoticeChannel";
import {
  beginAddingDataDirectory,
  buildAccount,
  commitAddingDataDirectory,
  deleteUnusedDataDirectory,
  isAccountAdditionCancelled,
  parseAccountWindowResult,
  waitForDesktopLogin,
} from "./accountWindowFlows";
import type { PendingAccountName } from "./useAccounts";

interface AccountAdditionDeps {
  isAddingRef: React.RefObject<boolean>;
  isMobile: boolean;
  pendingAccountName: PendingAccountName | null;
  setPendingAccountName: (pending: PendingAccountName | null) => void;
  addAccount: (account: Account) => void;
}

export function useAccountAddition({
  isAddingRef,
  isMobile,
  pendingAccountName,
  setPendingAccountName,
  addAccount,
}: AccountAdditionDeps) {
  const requestAccountName = useCallback(
    (
      accountId: string,
      dataDirectory: string,
      windowLabel: string,
      xUserId?: string | null,
    ) => {
      const currentAccounts = useAppStore.getState().accounts;
      setPendingAccountName({
        accountId,
        dataDirectory,
        windowLabel,
        defaultValue: i18n.t("accounts:defaultName", {
          n: currentAccounts.length + 1,
        }),
        xUserId: xUserId ?? undefined,
      });
    },
    [setPendingAccountName],
  );

  const submitAccountName = useCallback(
    async (name: string) => {
      const pending = pendingAccountName;
      if (!pending) return;

      const currentAccounts = useAppStore.getState().accounts;
      const account = buildAccount(
        pending,
        name,
        currentAccounts.length,
        new Date().toISOString(),
      );

      addAccount(account);
      commitAddingDataDirectory(pending.dataDirectory);
      setPendingAccountName(null);
      await invoke(IPC_COMMANDS.CLOSE_WINDOW, {
        label: pending.windowLabel,
      }).catch(() => {});
    },
    [pendingAccountName, addAccount, setPendingAccountName],
  );

  const cancelAccountName = useCallback(() => {
    const pending = pendingAccountName;
    setPendingAccountName(null);
    if (pending) {
      // ログインウィンドウ（既に閉じている場合もあるためエラーは無視）を確実に閉じてから、
      // ログインで作成された未使用の保存先ディレクトリを削除する
      // （WebView がフォルダを使用中のため、閉じた後に削除する順序を守る）。
      invoke(IPC_COMMANDS.CLOSE_WINDOW, { label: pending.windowLabel })
        .catch(() => {})
        .then(() =>
          deleteUnusedDataDirectory(
            pending.dataDirectory,
            "cancelAccountName:deleteAccountData",
          ),
        );
    }
  }, [pendingAccountName, setPendingAccountName]);

  const startAddAccount = useCallback(async () => {
    // バックアップ復元中はアカウントの追加を始めない（復元の置換と競合するため）
    if (
      isAddingRef.current ||
      pendingAccountName ||
      useAppStore.getState().restoreInProgress
    )
      return;
    isAddingRef.current = true;

    const addAccountOnMobile = async () => {
      // -----------------------------------------------
      // mobile 専用フロー
      // -----------------------------------------------
      // open_add_account_window は AddAccount Activity が終了するまでブロックする。
      // JavaScript は WebView が suspend 中に一時停止し、
      // AddAccount が finish() して MainActivity が前面に戻った時点で再開する。
      // 成功: resolve → アカウント名入力ダイアログ表示へ
      // キャンセル（バックボタン）: reject("cancelled") → 何もしない
      const raw = await invoke<string>(IPC_COMMANDS.OPEN_ADD_ACCOUNT_WINDOW);
      const parsed = parseAccountWindowResult(raw);
      beginAddingDataDirectory(parsed.dataDirectory);
      requestAccountName(
        parsed.accountId,
        parsed.dataDirectory,
        parsed.windowLabel,
        parsed.xUserId,
      );
    };

    const addAccountOnDesktop = async () => {
      // -----------------------------------------------
      // desktop 専用フロー
      // -----------------------------------------------
      // open_add_account_window はウィンドウを開いて即座に返る。
      // Rust の URL ポーリングがログイン完了を検出して emit するイベントを listen する。
      const raw = await invoke<string>(IPC_COMMANDS.OPEN_ADD_ACCOUNT_WINDOW);
      const { accountId, dataDirectory, windowLabel } =
        parseAccountWindowResult(raw);
      beginAddingDataDirectory(dataDirectory);
      await waitForDesktopLogin(dataDirectory, windowLabel, (xUserId) =>
        requestAccountName(accountId, dataDirectory, windowLabel, xUserId),
      );
    };

    try {
      if (isMobile) {
        await addAccountOnMobile();
      } else {
        await addAccountOnDesktop();
      }
    } catch (e) {
      // キャンセル（mobile: 戻る操作、desktop: ウィンドウを閉じる）は正常フローで、表示しない
      if (!isAccountAdditionCancelled(e)) {
        logError("startAddAccount")(e);
        showAccountNotice({
          title: i18n.t("accounts:notice.addFailedTitle"),
          message: i18n.t("accounts:notice.addFailedMessage"),
        });
      }
    } finally {
      isAddingRef.current = false;
    }
  }, [isAddingRef, isMobile, pendingAccountName, requestAccountName]);

  return { submitAccountName, cancelAccountName, startAddAccount };
}
