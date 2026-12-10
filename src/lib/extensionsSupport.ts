import { platform } from "@tauri-apps/plugin-os";
import { sortByOrder } from "@/lib/columnOrder";
import type { Account, Column } from "@/types";

/** 拡張機能の管理に対応する環境か（Windows デスクトップのみ） */
export function isExtensionsSupported(
  platformName: string,
  isMobile: boolean,
): boolean {
  return platformName === "windows" && !isMobile;
}

/** 現在の OS 名。取得できない環境（ブラウザ上の Storybook など）では空文字 */
export function currentPlatformName(): string {
  try {
    return platform();
  } catch {
    return "";
  }
}

/**
 * ポップアップ / オプションページを開くアカウントを決める。
 * 選択中のアカウント → 先頭カラムのアカウント → null の順。
 */
export function resolveExtensionPageAccountId(
  activeAccountId: string | null,
  columnAccountIds: string[],
): string | null {
  return activeAccountId || columnAccountIds[0] || null;
}

/**
 * 拡張機能のポップアップ / オプションを開くアカウント（アクティブカラム → 先頭カラム）を導出する。
 * 登録済みアカウントのカラムだけを order 順に並べて対象にする。
 */
export function deriveExtensionPageAccountId(
  accounts: Account[],
  columns: Column[],
  activeColumnId: string | null,
): string | null {
  const knownAccountIds = new Set(accounts.map((a) => a.id));
  const sortedColumns = sortByOrder(columns).filter((col) =>
    knownAccountIds.has(col.accountId),
  );
  const activeAccountId =
    sortedColumns.find((col) => col.id === activeColumnId)?.accountId ?? null;
  return resolveExtensionPageAccountId(
    activeAccountId,
    sortedColumns.map((col) => col.accountId),
  );
}
