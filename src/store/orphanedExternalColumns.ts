import { isExternalColumn } from "@/lib/columnKind";
import type { Column, ColumnPreset } from "@/types";

/**
 * 候補のうち、現在の配置とどのプリセットからも参照されていない外部サイトカラムの ID を返す。
 * 外部サイトカラムのデータフォルダ（Cookie を含む）は ID ごとにあり、参照が無くなると開く手段も消す手段も無くなる。
 */
export function orphanedExternalColumnIds(
  candidates: readonly Column[],
  columns: readonly Column[],
  presets: readonly ColumnPreset[],
): string[] {
  const referenced = new Set(
    [...columns, ...presets.flatMap((p) => p.columns)].map((c) => c.id),
  );
  const orphaned = candidates.filter(
    (c) => isExternalColumn(c) && !referenced.has(c.id),
  );
  return [...new Set(orphaned.map((c) => c.id))];
}
