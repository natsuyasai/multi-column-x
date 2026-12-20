import { create } from "zustand";
import type { AutoStop, SkipReason } from "@/lib/autoReloadScheduler";

export interface AutoReloadPause {
  reason: SkipReason;
  /** autoStop のときの再開予定時刻(ms) */
  until?: number;
}
export interface ColumnView {
  remaining: number;
  pause: AutoReloadPause | null;
  /** 順番待ち（揺らぎありで時刻を過ぎ、見送りも無いのにまだ始まっていない） */
  queued: boolean;
}
type ReloadAllPhase = "idle" | "running" | "cooldown";

interface Activity {
  appActive: boolean;
  minimized: boolean;
}

interface AutoReloadStoreState {
  /** スケジューラの出力（カラムごと）。表示は per-column セレクタで購読する */
  view: Record<string, ColumnView>;
  autoStops: Record<string, AutoStop>;
  /** 入力: アプリの活動状態 */
  activity: Activity;
  /** 入力: 表示中のカラム。null = 不明（全カラム表示中とみなす） */
  visibleColumnIds: ReadonlySet<string> | null;
  /** 全カラム更新の受付状態 */
  reloadAllPhase: ReloadAllPhase;
  setSnapshot: (
    view: Record<string, ColumnView>,
    autoStops: Record<string, AutoStop>,
  ) => void;
  setActivity: (activity: Activity) => void;
  setVisibleColumnIds: (ids: ReadonlySet<string> | null) => void;
  setReloadAllPhase: (phase: ReloadAllPhase) => void;
}

function samePause(
  a: AutoReloadPause | null,
  b: AutoReloadPause | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.reason === b.reason && a.until === b.until;
}

/** 前回と同じ内容のカラムは前回のオブジェクトを再利用する。全部同じなら previous をそのまま返す */
function reuseView(
  previous: Record<string, ColumnView>,
  next: Record<string, ColumnView>,
): Record<string, ColumnView> {
  const nextKeys = Object.keys(next);
  let changed = nextKeys.length !== Object.keys(previous).length;
  const merged: Record<string, ColumnView> = {};
  for (const id of nextKeys) {
    const prev = previous[id];
    const cur = next[id];
    if (
      prev !== undefined &&
      prev.remaining === cur.remaining &&
      prev.queued === cur.queued &&
      samePause(prev.pause, cur.pause)
    ) {
      merged[id] = prev;
    } else {
      merged[id] = cur;
      changed = true;
    }
  }
  return changed ? merged : previous;
}

function reuseAutoStops(
  previous: Record<string, AutoStop>,
  next: Record<string, AutoStop>,
): Record<string, AutoStop> {
  const nextKeys = Object.keys(next);
  let changed = nextKeys.length !== Object.keys(previous).length;
  const merged: Record<string, AutoStop> = {};
  for (const id of nextKeys) {
    const prev = previous[id];
    const cur = next[id];
    if (
      prev !== undefined &&
      prev.until === cur.until &&
      prev.reason === cur.reason
    ) {
      merged[id] = prev;
    } else {
      merged[id] = cur;
      changed = true;
    }
  }
  return changed ? merged : previous;
}

/** 毎秒変わる自動更新の状態。永続化しない（useAppStore に置くと App 全体が毎秒再描画される） */
export const useAutoReloadStore = create<AutoReloadStoreState>((set, get) => ({
  view: {},
  autoStops: {},
  activity: { appActive: true, minimized: false },
  visibleColumnIds: null,
  reloadAllPhase: "idle",
  setSnapshot: (view, autoStops) => {
    const { view: prevView, autoStops: prevStops } = get();
    const nextView = reuseView(prevView, view);
    const nextStops = reuseAutoStops(prevStops, autoStops);
    if (nextView === prevView && nextStops === prevStops) return;
    set({ view: nextView, autoStops: nextStops });
  },
  setActivity: (activity) => set({ activity }),
  setVisibleColumnIds: (visibleColumnIds) => set({ visibleColumnIds }),
  setReloadAllPhase: (reloadAllPhase) => set({ reloadAllPhase }),
}));
