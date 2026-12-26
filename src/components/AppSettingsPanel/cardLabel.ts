import type { AppTFunction } from "@/i18n/types";
import { getPageTypeLabel, type Account, type Column } from "@/types";

export function accountName(column: Column, accounts: Account[]): string {
  const account = accounts.find((a) => a.id === column.accountId);
  return account?.label ?? column.accountId;
}

/** カラムを指す全体の名前。表示名が無ければ「アカウント名 - ページ種別」 */
export function fullCardName(
  column: Column,
  accounts: Account[],
  t: AppTFunction,
): string {
  return (
    column.label ||
    `${accountName(column, accounts)} - ${getPageTypeLabel(column, t)}`
  );
}
