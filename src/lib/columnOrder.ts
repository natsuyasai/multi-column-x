// カラムの表示順序（order）とグリッド列グループに関する純粋ロジック（Tauri / React 非依存）
import type { Column } from "@/types";

/** order 昇順に並べた新しい配列を返す（元の配列は変更しない。安定ソート） */
export function sortByOrder<T extends { order: number }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => a.order - b.order);
}

export interface ColumnGroup {
  gridCol: number;
  columns: Column[];
}

/** gridCol ごとにカラムをまとめ、gridCol 昇順・グループ内は gridRow 昇順で返す */
export function buildGroups(columns: Column[]): ColumnGroup[] {
  const byCol = new Map<number, Column[]>();
  for (const col of columns) {
    if (col.gridCol >= 1 && col.gridRow >= 1) {
      if (!byCol.has(col.gridCol)) byCol.set(col.gridCol, []);
      byCol.get(col.gridCol)!.push(col);
    }
  }
  return [...byCol.entries()]
    .sort(([a], [b]) => a - b)
    .map(([gridCol, cols]) => ({
      gridCol,
      columns: [...cols].sort((a, b) => a.gridRow - b.gridRow),
    }));
}

/** order を gridCol 昇順 → gridRow 昇順で 0..n-1 に振り直す。未割当は既存 order 順で末尾 */
export function normalizeOrder(columns: Column[]): Column[] {
  const assigned = columns.filter((c) => c.gridCol >= 1 && c.gridRow >= 1);
  const unassigned = columns.filter((c) => !(c.gridCol >= 1 && c.gridRow >= 1));

  const sortedAssigned = [...assigned].sort((a, b) =>
    a.gridCol !== b.gridCol ? a.gridCol - b.gridCol : a.gridRow - b.gridRow,
  );

  const orderMap = new Map<string, number>();
  sortedAssigned.forEach((col, i) => orderMap.set(col.id, i));

  const sortedUnassigned = sortByOrder(unassigned);
  sortedUnassigned.forEach((col, i) =>
    orderMap.set(col.id, sortedAssigned.length + i),
  );

  return columns.map((c) => ({ ...c, order: orderMap.get(c.id) ?? c.order }));
}

/**
 * D&D の active / over の id（各グループ先頭カラムの id）を、moveGroup に渡す
 * グループ index へ変換する。同一 id・未知の id・先頭以外のカラム id は null。
 */
export function resolveGroupMove(
  columns: Column[],
  activeId: string,
  overId: string,
): { fromIdx: number; toIdx: number } | null {
  if (activeId === overId) return null;
  const heads = buildGroups(columns).map((g) => g.columns[0].id);
  const fromIdx = heads.indexOf(activeId);
  const toIdx = heads.indexOf(overId);
  if (fromIdx < 0 || toIdx < 0) return null;
  return { fromIdx, toIdx };
}

/**
 * 列グループを fromIdx から toIdx へ移動する。
 * gridCol の値集合（スロット）は保持し、並べ替え後の順序で再配分する
 * （飛び番の空き列を詰めないため）。order も再正規化する。
 */
export function moveGroup(
  columns: Column[],
  fromIdx: number,
  toIdx: number,
): Column[] {
  const groups = buildGroups(columns);
  if (fromIdx < 0 || fromIdx >= groups.length) return columns;
  if (toIdx < 0 || toIdx >= groups.length) return columns;
  if (fromIdx === toIdx) return columns;

  const slots = groups.map((g) => g.gridCol); // buildGroups が昇順を保証

  const reordered = [...groups];
  const [moved] = reordered.splice(fromIdx, 1);
  reordered.splice(toIdx, 0, moved);

  const newGridColById = new Map<string, number>();
  reordered.forEach((g, i) => {
    for (const col of g.columns) newGridColById.set(col.id, slots[i]);
  });

  return normalizeOrder(
    columns.map((c) => {
      const gc = newGridColById.get(c.id);
      return gc === undefined ? c : { ...c, gridCol: gc };
    }),
  );
}
