import { useMemo } from "react";
import { deriveExtensionPageAccountId } from "@/lib/extensionsSupport";
import type { Account, Column } from "@/types";

/** 拡張機能のポップアップ / オプションを開くアカウント（アクティブカラム → 先頭カラム） */
export function useExtensionPageAccountId(
  accounts: Account[],
  columns: Column[],
  activeColumnId: string | null,
): string | null {
  return useMemo(
    () => deriveExtensionPageAccountId(accounts, columns, activeColumnId),
    [accounts, columns, activeColumnId],
  );
}
