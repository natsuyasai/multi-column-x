import type { ColumnBounds } from "@/lib/gridLayout";

/**
 * デスクトップ: 横方向に一部でも表示領域に入るカラムの id。
 * 縦方向は見ない（縦積みの最下段がコンテナ外へはみ出す仕様のため、安全側 = 表示中とみなす）。
 * bounds がまだ無いカラム（追加直後）は表示中に含める。
 */
export function computeDesktopVisibleColumnIds(
  allColumnIds: readonly string[],
  bounds: Readonly<Record<string, Pick<ColumnBounds, "x" | "width">>>,
  containerWidth: number,
): Set<string> {
  const visible = new Set<string>();
  for (const id of allColumnIds) {
    const b = bounds[id];
    if (!b || (b.x + b.width > 0 && b.x < containerWidth)) visible.add(id);
  }
  return visible;
}

/** Android: レイアウト結果で表示される（x >= 0）カラムの id（`splitByVisibility` と同じ規則）。 */
export function computeMobileVisibleColumnIds(
  layout: Readonly<Record<string, Pick<ColumnBounds, "x">>>,
): Set<string> {
  return new Set(
    Object.entries(layout)
      .filter(([, b]) => b.x >= 0)
      .map(([id]) => id),
  );
}
