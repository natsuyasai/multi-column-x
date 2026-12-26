// src/hooks/useAccountRemoval.ts
// アカウントの削除（確認 → カラムと保存先の削除）と削除保留フォルダの再実行。useAccounts の内部フック
import { useCallback } from "react";
import i18n from "@/i18n";
import { isActiveDataDirectory } from "@/lib/dataDirectoryGuard";
import { currentPlatformName } from "@/lib/extensionsSupport";
import { logError } from "@/lib/log";
import { removeColumnWebview } from "@/services/columnWebview";
import { takeLeftoverDataDirectory } from "@/store/leftoverDataDirectories";
import { useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import {
  deleteAccountData,
  deleteUnusedDataDirectory,
  isAddingDataDirectory,
} from "./accountWindowFlows";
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

    // 1. 対象アカウントのカラムを store から外す。ストアに無いカラムは作成されないので、
    //    破棄を待つ間に順次作成や作り直しがこのアカウントのカラムを作ることは無い。
    const removing = columns.filter((c) => c.accountId === pending.id);
    // 破棄の途中でアカウント管理を閉じても削除するカラムを基準に配置しないよう、先に選択を移す
    notifyColumnsRemoving(removing.map((c) => c.id));
    removeColumnsByAccount(pending.id);
    // 2. WebView をすべて破棄する（作成中ならその完了を待つ）。保存先の削除より先に終える必要がある
    //    （Windows の WebView2 はカラムWebViewが使用中のフォルダをロックするため）。
    await removeColumnWebviewsOf(removing);

    // 3. 保存先データフォルダを削除する。失敗しても致命的にはせず、
    //    再実行対象として記録した上でアカウント自体は削除する。
    //    消せても作り直されうるなら、次の起動で消せるよう記録する（失敗ではないので通知しない）。
    try {
      if (await deleteAccountData(pending.dataDirectory)) {
        addPendingDataDirectoryDeletion(pending.dataDirectory);
      }
    } catch (e) {
      logError("confirmRemoval:deleteAccountData")(e);
      addPendingDataDirectoryDeletion(pending.dataDirectory);
      setAccountNotice({
        title: i18n.t("accounts:notice.removeFailedTitle"),
        // Linux の設定画面は、この起動で手放したフォルダを再実行の対象に出さない
        message:
          currentPlatformName() === "linux"
            ? i18n.t("accounts:notice.removeFailedRetryOnLaunchMessage")
            : i18n.t("accounts:notice.removeFailedMessage"),
      });
    }

    // 4. 確認や削除を待つ間に再認証が終わっていると、保存先が替わっている。登録を消すとどこからも
    //    参照されなくなるので、先に削除予定へ載せてから消す。
    const latest = useAppStore
      .getState()
      .accounts.find((a) => a.id === pending.id)?.dataDirectory;
    const replaced = latest !== undefined && latest !== pending.dataDirectory;
    if (replaced) addPendingDataDirectoryDeletion(latest);
    removeAccount(pending.id);
    if (replaced) {
      await deleteUnusedDataDirectory(
        latest,
        "confirmRemoval:deleteReauthenticatedData",
      );
    }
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
   * この起動で手放したフォルダは、消しても作り直されうる環境（Linux）では予定に残し、次の起動で外す。
   * 予定から外せるのは、前回までの起動から残っているものだけ。
   */
  const retryPendingDataDirectoryDeletions = useCallback(async (): Promise<{
    remaining: number;
  }> => {
    const attempted =
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
    const remaining: string[] = [];
    // 失敗ではないが予定に残すもの（追加中で消さない・消しても作り直されうる）
    const kept: string[] = [];
    for (const dir of attempted) {
      if (isAddingDataDirectory(dir)) {
        kept.push(dir);
        continue;
      }
      // 前の削除を待つ間にアカウントやカラムが変わりうるので、1件ごとに読み直す
      const { accounts: currentAccounts, columns: currentColumns } =
        useAppStore.getState();
      if (isActiveDataDirectory(dir, currentAccounts, currentColumns)) {
        takeLeftoverDataDirectory(dir);
        continue;
      }
      try {
        const mayReappear = await deleteAccountData(dir);
        const isLeftover = takeLeftoverDataDirectory(dir);
        if (mayReappear && !isLeftover) kept.push(dir);
      } catch (e) {
        logError("retryPendingDataDirectoryDeletions")(e);
        remaining.push(dir);
      }
    }
    // 待つ間に予定から外れたもの（プリセットで戻った外部カラムなど）は、失敗していても入れ直さない
    setPendingDataDirectoryDeletions((current) =>
      current.filter(
        (dir) =>
          !attempted.includes(dir) ||
          kept.includes(dir) ||
          remaining.includes(dir),
      ),
    );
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
