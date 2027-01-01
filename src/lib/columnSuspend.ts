// 画面外のカラムを休止する判定（純関数）。時刻は引数で受ける。
import { isComposeColumn, isExternalColumn } from "@/lib/columnKind";
import type { ColumnSuspendState } from "@/store/useColumnSuspendStore";
import type { Column } from "@/types";

/** 画面外に出てから休止するまでの時間 */
export const SUSPEND_AFTER_OFFSCREEN_MS = 5 * 60_000;
/** 状態を確かめられない・入力途中などで見送ったカラムを、尋ね直さない時間 */
export const SUSPEND_RETRY_MS = 30_000;

export interface OffscreenTracker {
  /** 前回更新した時刻。まだ無ければ null */
  updatedAt: number | null;
  /** カラム ID → 画面外になった時刻 */
  since: Readonly<Record<string, number>>;
}

export const EMPTY_OFFSCREEN_TRACKER: OffscreenTracker = {
  updatedAt: null,
  since: {},
};

/** ページを閉じたままのカラムか（開き直しの途中は含めない） */
export function isClosedBySuspension(
  state: ColumnSuspendState | undefined,
): boolean {
  return state === "suspended" || state === "failed";
}

/** 横スクロールで表示領域に入っているか（表示中の集合が不明なら表示中とみなす） */
export function isOnScreen(
  columnId: string,
  visibleColumnIds: ReadonlySet<string> | null,
): boolean {
  return visibleColumnIds?.has(columnId) ?? true;
}

interface TrackInput {
  now: number;
  columnIds: readonly string[];
  visibleColumnIds: ReadonlySet<string> | null;
  dialogOpen: boolean;
  isBuilt: (columnId: string) => boolean;
}

/**
 * 画面外になった時刻を更新する。作り終えていないカラムは数えない。
 * ダイアログ表示中は経過時間を進めず、表示中かどうかの変化も取り込まない。
 * 端末の時計が戻った場合は、記録も同じだけ戻して経過時間を保つ。
 */
export function trackOffscreen(
  prev: OffscreenTracker,
  { now, columnIds, visibleColumnIds, dialogOpen, isBuilt }: TrackInput,
): OffscreenTracker {
  const elapsed = prev.updatedAt === null ? 0 : now - prev.updatedAt;
  const shift = dialogOpen || elapsed < 0 ? elapsed : 0;
  const since: Record<string, number> = {};
  for (const id of columnIds) {
    if (!isBuilt(id)) continue;
    const recorded = prev.since[id];
    if (!dialogOpen && isOnScreen(id, visibleColumnIds)) continue;
    if (recorded !== undefined) since[id] = recorded + shift;
    else if (!dialogOpen) since[id] = now;
  }
  return { updatedAt: now, since };
}

/** 休止してよい種類・設定のカラムか */
export function canSuspendColumn(column: Column): boolean {
  return (
    !isComposeColumn(column) &&
    !isExternalColumn(column) &&
    !column.settings.desktopNotifyEnabled
  );
}

interface CandidateInput {
  now: number;
  columns: readonly Column[];
  since: OffscreenTracker["since"];
  isSuspended: (columnId: string) => boolean;
  /** カラム ID → 見送った時刻 */
  skippedAt: ReadonlyMap<string, number>;
}

/** 見送った直後か（時計が戻って未来の時刻になった記録は無効にする） */
function isRecentlySkipped(at: number | undefined, now: number): boolean {
  return at !== undefined && now >= at && now - at < SUSPEND_RETRY_MS;
}

/** 次に休止するカラム。画面外になったのが早い順に 1 つ。無ければ null */
export function pickSuspendCandidate({
  now,
  columns,
  since,
  isSuspended,
  skippedAt,
}: CandidateInput): string | null {
  let picked: { id: string; since: number } | null = null;
  for (const column of columns) {
    const from = since[column.id];
    if (from === undefined || now - from < SUSPEND_AFTER_OFFSCREEN_MS) continue;
    if (!canSuspendColumn(column) || isSuspended(column.id)) continue;
    if (isRecentlySkipped(skippedAt.get(column.id), now)) continue;
    if (picked === null || from < picked.since) {
      picked = { id: column.id, since: from };
    }
  }
  return picked?.id ?? null;
}

/** 順番待ちのうち次に開き直すカラム。画面内のものを先にする。無ければ null */
export function pickWakeTarget(
  waiting: readonly string[],
  visibleColumnIds: ReadonlySet<string> | null,
): string | null {
  return (
    waiting.find((id) => isOnScreen(id, visibleColumnIds)) ?? waiting[0] ?? null
  );
}
