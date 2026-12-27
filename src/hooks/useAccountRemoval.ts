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

    // 3. 保存先を削除予定に載せてから、登録を消す。途中でアプリが終了しても、次の起動で消せる。
    //    確認や破棄を待つ間に再認証が終わっていると保存先が替わっているので、新しい方も消す。
    const latest = useAppStore
      .getState()
      .accounts.find((a) => a.id === pending.id)?.dataDirectory;
    const directories = [
      ...new Set([pending.dataDirectory, latest ?? pending.dataDirectory]),
    ];
    directories.forEach(addPendingDataDirectoryDeletion);
    removeAccount(pending.id);

    // 4. 登録を消した設定を保存できてから、保存先を消す。保存できていないと、次の起動でアカウントが戻るので、
    //    消さずに予定へ残す（保存の失敗は、保存側の通知が知らせる）。
    //    再認証の途中の保存先は、カラムの作り直しがまだ使っている。再認証の側が終わりに消す。
    if (!(await useAppStore.getState().ensureSettingsSaved())) return;
    let allDeleted = true;
    for (const dir of directories) {
      if (isAddingDataDirectory(dir)) continue;
      const deleted = await deleteUnusedDataDirectory(
        dir,
        "confirmRemoval:deleteAccountData",
      );
      allDeleted = allDeleted && deleted;
    }
    if (allDeleted) return;
    setAccountNotice({
      title: i18n.t("accounts:notice.removeFailedTitle"),
      // Linux の設定画面は、この起動で手放したフォルダを再実行の対象に出さない
      message:
        currentPlatformName() === "linux"
          ? i18n.t("accounts:notice.removeFailedRetryOnLaunchMessage")
          : i18n.t("accounts:notice.removeFailedMessage"),
    });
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
   * 再実行中に他の操作で追加・取り消しされた削除予定は、そのまま尊重する。
   * 安全策として、現在登録中のいずれかのアカウントの dataDirectory と一致するパスは
   * （誤って生きているアカウント・外部カラムのデータを消さないよう）削除を実行せず、対象からのみ外す。
   * 追加中の保存先は削除せず、予定に残す。
   * この起動で手放したフォルダは、消しても作り直されうる環境（Linux）では予定に残し、次の起動で外す。
   * 予定から外せるのは、前回までの起動から残っているものだけ。
   * 設定を保存できていなければ、保存済みの設定がまだ使うデータかもしれないので、何も消さない。
   */
  const retryPendingDataDirectoryDeletions = useCallback(async (): Promise<{
    remaining: number;
  }> => {
    // 予定から外すのは、その 1 件の判定が済んだ時点で行う。最後にまとめて外すと、ほかの削除を待つ間に
    // 載せ直されたもの（プリセットで戻してまた閉じた外部カラムなど）まで外れる
    const forget = (dir: string) =>
      setPendingDataDirectoryDeletions((current) =>
        current.filter((d) => d !== dir),
      );
    const attempted =
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
    let remaining = 0;
    for (const dir of attempted) {
      if (isAddingDataDirectory(dir)) continue;
      const saved = await useAppStore.getState().ensureSettingsSaved();
      // 前の削除を待つ間にアカウント・カラム・予定が変わりうるので、1件ごとに読み直す
      const {
        accounts: currentAccounts,
        columns: currentColumns,
        globalSettings,
      } = useAppStore.getState();
      if (!globalSettings.pendingDataDirectoryDeletions.includes(dir)) continue;
      if (isActiveDataDirectory(dir, currentAccounts, currentColumns)) {
        takeLeftoverDataDirectory(dir);
        forget(dir);
        continue;
      }
      if (!saved) {
        remaining += 1;
        continue;
      }
      try {
        const mayReappear = await deleteAccountData(dir);
        const isLeftover = takeLeftoverDataDirectory(dir);
        if (!mayReappear || isLeftover) forget(dir);
      } catch (e) {
        logError("retryPendingDataDirectoryDeletions")(e);
        remaining += 1;
      }
    }
    return { remaining };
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
