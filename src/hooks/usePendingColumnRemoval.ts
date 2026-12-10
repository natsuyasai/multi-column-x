import { useCallback, useState } from "react";
import { findColumnById } from "@/lib/findColumnById";
import type { Column } from "@/types";

interface UsePendingColumnRemovalResult {
  pendingColumnRemoval: Column | undefined;
  requestColumnRemoval: (columnId: string) => void;
  cancelColumnRemoval: () => void;
  confirmColumnRemoval: () => void;
}

/**
 * カラム削除の確認ダイアログ。id のみ保持し、対象カラムは都度 columns から導出する
 */
export function usePendingColumnRemoval(
  columns: Column[],
  handleRemoveColumn: (columnId: string) => Promise<unknown>,
): UsePendingColumnRemovalResult {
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
  const pendingColumnRemoval = findColumnById(columns, pendingColumnRemovalId);
  return {
    pendingColumnRemoval,
    requestColumnRemoval,
    cancelColumnRemoval,
    confirmColumnRemoval,
  };
}
