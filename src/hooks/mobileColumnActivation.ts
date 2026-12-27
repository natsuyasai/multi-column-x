// src/hooks/mobileColumnActivation.ts
// useMobileColumns のアクティブカラム切替・起動時復元で使う補助関数
import { BULK_LOAD_GAP_MS } from "@/lib/autoReloadScheduler";
import { computeMobileVisibleColumnIds } from "@/lib/columnVisibility";
import { type ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { runSeriallyWithInterval } from "@/lib/serialRunner";
import {
  createColumnWebview,
  resizeColumnWebview,
} from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { isColumnInStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Account, Column } from "@/types";

/** 起動時のカラムの作成に失敗したとき、作り直すまでの待ち時間 */
const CREATE_RETRY_DELAY_MS = 1000;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
 * 起動時の順次作成の途中（creator がある間）で、まだ作成していないカラムが表示される配置になったら、
 * 順番を待たずに先に作る（resize を未作成の WebView へ送らない）。
 * 複数列表示では表示される列をすべて作る（隣の列だけ空白になるのを避ける）。
 */
export async function ensureShownColumnsCreated(
  creator: MobileColumnCreator | null,
  columns: Column[],
  layout: Record<string, ColumnBounds>,
): Promise<void> {
  if (!creator) return;
  await Promise.all(
    columns
      .filter((c) => (layout[c.id]?.x ?? -1) >= 0)
      .map((c) => creator.ensureCreated(c.id, layout[c.id])),
  );
}

/** 起動時の順次作成の操作口 */
export interface MobileColumnCreator {
  /**
   * 表示されるカラムを先に、残りをタブの並び順に、1 秒間隔で 1 件ずつ作成する。
   * 全カラムの作成（または省略）が終わると解決する。
   */
  run(): Promise<void>;
  /** 起動時に表示されるカラムの作成が終わると解決する（`run` の途中で解決する） */
  readonly shownCreated: Promise<void>;
  /**
   * まだ作成していないカラムを、順番を待たずに作成する。作成済み・作成中のカラムには
   * 何もせず（二重作成しない）、作成中なら完了を待つ。`bounds` を省略すると
   * その時点のレイアウトで作る。
   */
  ensureCreated(columnId: string, bounds?: ColumnBounds): Promise<void>;
}

interface MobileColumnCreatorArgs {
  sortedByOrder: Column[];
  accounts: Account[];
  /**
   * 作成時点の最新レイアウト。起動中に選択が変わっても、その時点のレイアウトで作る
   * （古い x で作ると選ばれていないカラムが前面に出る）。
   */
  getLayout: () => Record<string, ColumnBounds>;
  /** 作成順（表示されるカラムを先にする）を決めるレイアウト。x >= 0 が「表示されるカラム」 */
  orderLayout: Record<string, ColumnBounds>;
  /** ダイアログ表示中か（作成のたびに読む）。省略時は常に閉じているとみなす */
  isDialogOpen?: () => boolean;
  /** ダイアログ表示中に全カラムを退避する画面外のレイアウト（`isDialogOpen` とセットで渡す） */
  getOffscreenLayout?: () => Record<string, ColumnBounds>;
}

/**
 * 起動時・一斉読み込みの Android のカラム作成。一斉に loadUrl を始めないよう、
 * 表示されるカラムを先に作り、残りをタブの並び順に 1 秒間隔で 1 件ずつ作る。
 * mobile の create_column_webview は visible = args.x >= 0.0 で可視判定する。
 */
export function createMobileColumnCreator({
  sortedByOrder,
  accounts,
  getLayout,
  orderLayout,
  isDialogOpen,
  getOffscreenLayout,
}: MobileColumnCreatorArgs): MobileColumnCreator {
  const isShown = (c: Column) => (orderLayout[c.id]?.x ?? -1) >= 0;
  const ordered = [
    ...sortedByOrder.filter(isShown),
    ...sortedByOrder.filter((c) => !isShown(c)),
  ];
  const shownIds = new Set(sortedByOrder.filter(isShown).map((c) => c.id));
  // 作成を始めたカラムの作成の完了（作成済みも残す）。二重作成の防止に使う
  const started = new Map<string, Promise<void>>();

  let resolveShown: () => void = () => {};
  const shownCreated = new Promise<void>((resolve) => {
    resolveShown = resolve;
  });
  let remainingShown = shownIds.size;
  if (remainingShown === 0) resolveShown();
  const markDone = (columnId: string) => {
    if (!shownIds.delete(columnId)) return;
    remainingShown -= 1;
    if (remainingShown === 0) resolveShown();
  };

  const create = (column: Column, bounds?: ColumnBounds): Promise<void> => {
    const existing = started.get(column.id);
    if (existing) return existing;
    const created = (async () => {
      try {
        // 順番が来るまでに削除されたカラムは作らない
        if (!isColumnInStore(column.id)) return;
        const dataDirectory = await resolveColumnDataDirectory(
          column,
          accounts,
        );
        if (dataDirectory === undefined) return;
        const currentBounds = () =>
          getLayout()[column.id] ?? orderLayout[column.id];
        let createBounds = bounds ?? currentBounds();
        try {
          await createColumnWebview(column, dataDirectory, createBounds);
        } catch (error) {
          logError("restoreMobileColumns:createColumnWebview")(error);
          // 端末の処理が詰まると、作成は時間切れで取り消される。起動時の作成はほかに機会が無く、
          // 空白のまま残るため 1 回だけ作り直す。何度も失敗するカラムで残りの作成を止めない
          await wait(CREATE_RETRY_DELAY_MS);
          if (!isColumnInStore(column.id)) return;
          // 待つ間に選択が変わったかもしれないため、いまの配置で作る
          createBounds = currentBounds();
          await createColumnWebview(column, dataDirectory, createBounds).catch(
            logError("restoreMobileColumns:retryCreateColumnWebview"),
          );
        }
        // 作成中にダイアログが開いた場合、ダイアログ側の退避は作成前（存在しない WebView）に
        // 当たって空振りしている。表示位置で作ったこのカラムをここで退避し直す。
        const offscreen = getOffscreenLayout?.()[column.id];
        if (createBounds.x >= 0 && offscreen && isDialogOpen?.()) {
          await resizeColumnWebview(column.id, offscreen).catch(
            logError("restoreMobileColumns:evacuateCreatedColumn"),
          );
        }
      } finally {
        markDone(column.id);
      }
    })();
    started.set(column.id, created);
    return created;
  };

  return {
    shownCreated,
    ensureCreated: (columnId, bounds) => {
      const column = sortedByOrder.find((c) => c.id === columnId);
      return column ? create(column, bounds) : Promise.resolve();
    },
    async run() {
      try {
        await runSeriallyWithInterval(
          ordered,
          async (column) => {
            const existing = started.get(column.id);
            if (existing) {
              // 切り替えで先に作られたカラム。作成の完了だけ待ち、順番は進める
              await existing;
              return false;
            }
            if (!isColumnInStore(column.id)) {
              markDone(column.id);
              return false;
            }
            await create(column);
          },
          BULK_LOAD_GAP_MS,
        );
      } finally {
        resolveShown();
      }
    },
  };
}
