// src/hooks/mobileColumnActivation.ts
// useMobileColumns のアクティブカラム切替・起動時復元で使う補助関数
import { computeMobileVisibleColumnIds } from "@/lib/columnVisibility";
import { type ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import {
  createColumnWebview,
  resizeColumnWebview,
} from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Account, Column } from "@/types";

/**
 * アクティブカラムを末尾に並べ替えた配列を返す（他の相対順は保つ）。
 * Kotlin 側 activeColumnWebViewId は最後の showColumnWebView で決まるため、
 * アクティブカラムを必ず最後に送るために使う。
 */
function orderActiveLast(columns: Column[], activeId: string): Column[] {
  const sortKey = (column: Column) => (column.id === activeId ? 1 : 0);
  return [...columns].sort((a, b) => sortKey(a) - sortKey(b));
}

/**
 * レイアウト結果から、画面外へ退避するカラム（hidden）と表示するカラム（shown）に分ける。
 * shown はアクティブカラムを末尾に並べる。
 */
export function splitByVisibility(
  columns: Column[],
  layout: Record<string, ColumnBounds>,
  activeId: string,
): { hidden: Column[]; shown: Column[] } {
  return {
    hidden: columns.filter((c) => layout[c.id].x < 0),
    shown: orderActiveLast(
      columns.filter((c) => layout[c.id].x >= 0),
      activeId,
    ),
  };
}

/** 表示中のカラム集合（レイアウト結果で x >= 0 のもの）を自動更新スケジューラへ公開する。 */
export function publishMobileVisibleColumns(
  layout: Record<string, ColumnBounds>,
): void {
  useAutoReloadStore
    .getState()
    .setVisibleColumnIds(computeMobileVisibleColumnIds(layout));
}

/** 復元時にアクティブにするカラム。保存済み ID のカラムが無ければ先頭（order 最小）のカラム */
export function resolveRestoreTarget(
  sortedByOrder: Column[],
  savedId: string | null,
): Column | undefined {
  return (
    (savedId ? sortedByOrder.find((c) => c.id === savedId) : null) ??
    sortedByOrder[0]
  );
}

/**
 * 非表示分を並列に、表示分をアクティブカラムが最後になる順で直列に resize する。
 * isStale が真になった時点で残りの処理を打ち切る（最新の切替のみ完走させる）。
 */
export async function resizeForActiveColumn(
  columns: Column[],
  layout: Record<string, ColumnBounds>,
  activeId: string,
  isStale: () => boolean,
): Promise<void> {
  const { hidden, shown } = splitByVisibility(columns, layout, activeId);
  await Promise.all(
    hidden.map((col) =>
      resizeColumnWebview(col.id, layout[col.id]).catch(
        logError("setActiveColumn:resizeColumnWebview"),
      ),
    ),
  );
  if (isStale()) return;
  for (const col of shown) {
    if (isStale()) return;
    await resizeColumnWebview(col.id, layout[col.id]).catch(
      logError("setActiveColumn:resizeColumnWebview"),
    );
  }
}

/**
 * 全カラムを並列作成して loadUrl を一斉に開始する。mobile の
 * create_column_webview は visible = args.x >= 0.0 で可視判定するため、
 * 表示ペア（1〜2枚）が visible で作成される。
 */
export async function createAllMobileColumnWebviews(
  sortedByOrder: Column[],
  accounts: Account[],
  layout: Record<string, ColumnBounds>,
): Promise<void> {
  await Promise.all(
    sortedByOrder.map(async (column) => {
      const dataDirectory = await resolveColumnDataDirectory(column, accounts);
      if (dataDirectory === undefined) return;
      await createColumnWebview(column, dataDirectory, layout[column.id]).catch(
        logError("restoreMobileColumns:createColumnWebview"),
      );
    }),
  );
}
