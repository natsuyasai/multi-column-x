import { isExternalColumn } from "@/lib/columnKind";
import type { Account, Column } from "@/types";

/** パス末尾要素（区切りは / と \ の両方を許容） */
const lastSegment = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? "";

/** 存在する外部サイトカラムのデータフォルダか */
export function isExternalColumnDataDirectory(
  dir: string,
  columns: Column[],
): boolean {
  const name = lastSegment(dir);
  return columns.some((c) => isExternalColumn(c) && name === `column-${c.id}`);
}

/**
 * 現在使用中（登録中のアカウント、または存在する外部カラム）のデータフォルダか。
 * 使用中のフォルダは削除予定の再実行でも削除してはならない。
 */
export function isActiveDataDirectory(
  dir: string,
  accounts: Account[],
  columns: Column[],
): boolean {
  return (
    accounts.some((a) => a.dataDirectory === dir) ||
    isExternalColumnDataDirectory(dir, columns)
  );
}
