import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import { isExternalColumnDataDirectory } from "@/lib/dataDirectoryGuard";
import { logError } from "@/lib/log";
import { addLeftoverDataDirectories } from "@/store/leftoverDataDirectories";
import { useAppStore } from "@/store/useAppStore";

/**
 * どこからも参照されていない外部サイトカラムのデータフォルダを、削除予定に載せる。
 * 以前の版が、バックアップの復元で使われなくなったものを消さずに残していたため。
 * 候補は Rust が起動時の設定から決める。画面側の今の参照でもう一度確かめる。
 */
async function scheduleUnreferencedExternalDirectories(): Promise<void> {
  if (useAppStore.getState().settingsSaveBlocked) return;
  const found = await invoke<string[]>(
    IPC_COMMANDS.TAKE_UNREFERENCED_EXTERNAL_DIRECTORIES,
  );
  const {
    columns,
    globalSettings,
    restoreInProgress,
    addPendingDataDirectoryDeletion,
  } = useAppStore.getState();
  // 復元は配置を入れ替える途中なので判定できない。次の起動でまた見つかる
  if (restoreInProgress) return;
  const referenced = [
    ...columns,
    ...globalSettings.presets.flatMap((p) => p.columns),
  ];
  const unreferenced = found.filter(
    (dir) => !isExternalColumnDataDirectory(dir, referenced),
  );
  addLeftoverDataDirectories(unreferenced);
  unreferenced.forEach(addPendingDataDirectoryDeletion);
}

/**
 * 起動時（カラム復元完了後）に1回だけ、使われていないデータフォルダを探して削除予定に載せ、
 * 削除予定を再実行する。バックアップ復元中なら、復元の終了後に実行する。
 */
export function usePendingDataDirectoryCleanup(
  ready: boolean,
  retry: () => Promise<{ remaining: number }>,
): void {
  const ranRef = useRef(false);
  const restoreInProgress = useAppStore((s) => s.restoreInProgress);
  useEffect(() => {
    if (!ready || ranRef.current) return;
    // 復元中は実行しない（restoreInProgress を依存に持つので、復元の終了後に再評価される）
    if (restoreInProgress) return;
    ranRef.current = true;
    void (async () => {
      await scheduleUnreferencedExternalDirectories().catch(
        logError("scheduleUnreferencedExternalDirectories"),
      );
      const { pendingDataDirectoryDeletions } =
        useAppStore.getState().globalSettings;
      if (pendingDataDirectoryDeletions.length === 0) return;
      await retry().catch(logError("pendingDataDirectoryCleanup"));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 起動時1回のみ（ranRef）。retry の参照変化で再実行させない
  }, [ready, restoreInProgress]);
}
