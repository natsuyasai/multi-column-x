import { useEffect, useRef } from "react";
import { logError } from "@/lib/log";
import { useAppStore } from "@/store/useAppStore";

/**
 * 起動時（カラム復元完了後）に1回だけ、削除予定のデータフォルダを再実行する。
 * バックアップ復元中なら、復元の終了後に実行する。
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
    if (
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions
        .length === 0
    ) {
      return;
    }
    retry().catch(logError("pendingDataDirectoryCleanup"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 起動時1回のみ（ranRef）。retry の参照変化で再実行させない
  }, [ready, restoreInProgress]);
}
