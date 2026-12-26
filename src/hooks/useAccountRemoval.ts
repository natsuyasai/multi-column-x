// src/hooks/useAccountRemoval.ts
// アカウントの削除（確認 → カラムと保存先の削除）と削除保留フォルダの再実行。useAccounts の内部フック
import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import i18n from "@/i18n";
import { isActiveDataDirectory } from "@/lib/dataDirectoryGuard";
import { logError } from "@/lib/log";
import { removeColumnWebview } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import { isAddingDataDirectory } from "./accountWindowFlows";
import type { AccountNotice, PendingAccountRemoval } from "./useAccounts";
import { notifyColumnsRemoving } from "./useColumnRemoval";

interface AccountRemovalDeps {
  accounts: Account[];
  columns: Column[];
  pendingRemoval: PendingAccountRemoval | null;
  setPendingRemoval: (pending: PendingAccountRemoval | null) => void;
  setAccountNotice: (notice: AccountNotice | null) => void;
  removeAccount: (id: string) => void;
  removeColumnsByAccount: (accountId: string) => void;
  addPendingDataDirectoryDeletion: (dir: string) => void;
  setPendingDataDirectoryDeletions: (
    dirs: string[] | ((current: string[]) => string[]),
  ) => void;
}

/** 個別の破棄失敗はログのみに留め、後続の処理は続行する */
async function removeColumnWebviewsOf(columns: Column[]): Promise<void> {
  for (const column of columns) {
    try {
      await removeColumnWebview(column.id);
    } catch (e) {
      logError("confirmRemoval:removeColumnWebview")(e);
    }
  }
}

export function useAccountRemoval({
  accounts,
  columns,
  pendingRemoval,
  setPendingRemoval,
  setAccountNotice,
  removeAccount,
  removeColumnsByAccount,
  addPendingDataDirectoryDeletion,
  setPendingDataDirectoryDeletions,
}: AccountRemovalDeps) {
  const requestRemoveAccount = useCallback(
    (id: string) => {
      const account = accounts.find((a) => a.id === id);
      if (!account) return;
      setPendingRemoval({
        id: account.id,
        label: account.label,
        dataDirectory: account.dataDirectory,
      });
    },
    [accounts, setPendingRemoval],
  );

  const confirmRemoval = useCallback(async () => {
    const pending = pendingRemoval;
    if (!pending) return;
    setPendingRemoval(null);

    // 1. 対象アカウントのカラムのWebViewをすべて破棄する（保存先削除の前に行う必要がある。
    //    Windows の WebView2 はカラムWebViewが使用中のフォルダをロックするため）。
    const removing = columns.filter((c) => c.accountId === pending.id);
    // 破棄の途中でアカウント管理を閉じても削除するカラムを基準に配置しないよう、先に選択を移す
    notifyColumnsRemoving(removing.map((c) => c.id));
    await removeColumnWebviewsOf(removing);
    // 2. store からもカラムを削除する（状態変更のみ。WebView破棄は上で完了済み）。
    removeColumnsByAccount(pending.id);

    // 3. 保存先データフォルダを削除する。失敗しても致命的にはせず、
    //    再実行対象として記録した上でアカウント自体は削除する。
    try {
      await invoke(IPC_COMMANDS.DELETE_ACCOUNT_DATA, {
        dataDirectory: pending.dataDirectory,
      });
    } catch (e) {
      logError("confirmRemoval:deleteAccountData")(e);
      addPendingDataDirectoryDeletion(pending.dataDirectory);
      setAccountNotice({
        title: i18n.t("accounts:notice.removeFailedTitle"),
        message: i18n.t("accounts:notice.removeFailedMessage"),
      });
    }

    removeAccount(pending.id);
  }, [
    pendingRemoval,
    setPendingRemoval,
    setAccountNotice,
    columns,
    removeColumnsByAccount,
    addPendingDataDirectoryDeletion,
    removeAccount,
  ]);

  /**
   * アプリ設定画面から呼ばれる、削除保留中のデータフォルダの再実行。
   * 各パスへ DELETE_ACCOUNT_DATA を実行し、成功したものを再実行対象から外し、失敗したものを残す。
   * 再実行中に他の操作で追加された削除予定は残す（一覧は更新時点の最新から計算する）。
   * 安全策として、現在登録中のいずれかのアカウントの dataDirectory と一致するパスは
   * （誤って生きているアカウント・外部カラムのデータを消さないよう）削除を実行せず、対象からのみ外す。
   * 追加中の保存先は削除せず、予定に残す。
   */
  const retryPendingDataDirectoryDeletions = useCallback(async (): Promise<{
    remaining: number;
  }> => {
    const attempted =
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
    const remaining: string[] = [];
    // 追加中で消さず、予定に残すもの
    const adding: string[] = [];
    for (const dir of attempted) {
      if (isAddingDataDirectory(dir)) {
        adding.push(dir);
        continue;
      }
      // 前の削除を待つ間にアカウントやカラムが変わりうるので、1件ごとに読み直す
      const { accounts: currentAccounts, columns: currentColumns } =
        useAppStore.getState();
      if (isActiveDataDirectory(dir, currentAccounts, currentColumns)) {
        continue;
      }
      try {
        await invoke(IPC_COMMANDS.DELETE_ACCOUNT_DATA, { dataDirectory: dir });
      } catch (e) {
        logError("retryPendingDataDirectoryDeletions")(e);
        remaining.push(dir);
      }
    }
    setPendingDataDirectoryDeletions((current) => [
      ...current.filter(
        (dir) => !attempted.includes(dir) || adding.includes(dir),
      ),
      ...remaining,
    ]);
    return { remaining: remaining.length };
  }, [setPendingDataDirectoryDeletions]);

  const cancelRemoval = useCallback(() => {
    setPendingRemoval(null);
  }, [setPendingRemoval]);

  return {
    requestRemoveAccount,
    confirmRemoval,
    retryPendingDataDirectoryDeletions,
    cancelRemoval,
  };
}
