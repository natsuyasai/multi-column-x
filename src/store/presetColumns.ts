import { isExternalColumn } from "@/lib/columnKind";
import type { Account, Column, ColumnPreset } from "@/types";

/**
 * プリセットのうち、いま読み込めるカラムを返す。
 * 保存後に削除されたアカウントのカラムは WebView を作れず、空白の列だけが残るので除く。
 * 外部サイトのカラムはアカウントを持たない（accountId は自身の id）ので常に残す。
 */
export function loadablePresetColumns(
  preset: ColumnPreset,
  accounts: readonly Account[],
): Column[] {
  const accountIds = new Set(accounts.map((a) => a.id));
  return preset.columns.filter(
    (c) => isExternalColumn(c) || accountIds.has(c.accountId),
  );
}
