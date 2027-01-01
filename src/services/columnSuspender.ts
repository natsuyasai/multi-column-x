// 画面外のカラムの休止と開き直しの実行。休止の状態は useColumnSuspendStore が持つ。
// カラム WebView はアプリに 1 組しか無いので、実行中の状態はモジュールで 1 つだけ持つ。
import { isColumnBuilt, subscribeColumnBuild } from "@/lib/columnBuildRegistry";
import { sortByOrder } from "@/lib/columnOrder";
import {
  canSuspendColumn,
  EMPTY_OFFSCREEN_TRACKER,
  isOnScreen,
  pickSuspendCandidate,
  pickWakeTarget,
  SUSPEND_AFTER_OFFSCREEN_MS,
  trackOffscreen,
} from "@/lib/columnSuspend";
import { logError } from "@/lib/log";
import { queryColumnActivity } from "@/services/columnActivity";
import { removeColumnWebview } from "@/services/columnWebview";
import { isColumnInStore, useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import {
  isColumnSuspended,
  useColumnSuspendStore,
} from "@/store/useColumnSuspendStore";

const TICK_INTERVAL_MS = 1_000;
/** 横スクロールが止まったとみなすまでの時間 */
const SCROLL_SETTLE_MS = 300;
const PAGE_READY_TIMEOUT_MS = 20_000;
const PAGE_READY_POLL_MS = 500;

export interface ColumnSuspensionDeps {
  /** カラムの WebView を作り直す（開き直しに使う） */
  recreate: (columnId: string) => Promise<void>;
  isDialogOpen: () => boolean;
  /** 全カラムの作り直し中か */
  isRebuilding: () => boolean;
  /** 全カラムの作り直しが始まる通知を購読する。解除関数を返す */
  subscribeRebuildStart: (listener: () => void) => () => void;
}

export interface ColumnSuspension {
  /** 配置（横スクロール・リサイズ・並び替え）が変わった */
  notifyLayoutChanged: () => void;
  stop: () => void;
}

let recreateColumn: ((columnId: string) => Promise<void>) | null = null;
/** 実行中の開き直し */
const wakingNow = new Map<string, Promise<void>>();
/** 画面に入ったために順番待ちになったカラム（開き始める前に画面外へ出たら取りやめる） */
const queuedByView = new Set<string>();

function stateOf(columnId: string) {
  return useColumnSuspendStore.getState().states[columnId];
}

function visibleColumnIds() {
  return useAutoReloadStore.getState().visibleColumnIds;
}

function isEnabled(): boolean {
  return useAppStore.getState().globalSettings.columnSuspendEnabled;
}

async function openColumn(
  columnId: string,
  recreate: (columnId: string) => Promise<void>,
): Promise<void> {
  try {
    await recreate(columnId);
  } catch (e) {
    logError("columnSuspender:recreate")(e);
  }
  // 作成の通知や全カラムの作り直しで状態が消えていれば、ここでは何もしない
  if (stateOf(columnId) !== "waking") return;
  const { setState, clear } = useColumnSuspendStore.getState();
  if (isColumnBuilt(columnId)) clear(columnId);
  else setState(columnId, "failed");
}

/** 休止しているカラムを直ちに開き直す（手動の操作用）。休止していなければ何もしない */
export function wakeColumn(columnId: string): Promise<void> {
  const running = wakingNow.get(columnId);
  if (running) return running;
  if (!recreateColumn || !isColumnSuspended(columnId)) return Promise.resolve();
  queuedByView.delete(columnId);
  useColumnSuspendStore.getState().setState(columnId, "waking");
  const run = openColumn(columnId, recreateColumn).finally(() => {
    wakingNow.delete(columnId);
  });
  wakingNow.set(columnId, run);
  return run;
}

/**
 * 休止しているカラムを順番待ちに入れ、開いたページが応答するまで待つ。
 * 開き直せなかった・削除された場合は false。時間切れは true（呼び出し側は処理を続ける）。
 */
export async function wakeColumnAndWaitForPage(
  columnId: string,
): Promise<boolean> {
  if (isColumnSuspended(columnId) && !wakingNow.has(columnId)) {
    queuedByView.delete(columnId);
    useColumnSuspendStore.getState().setState(columnId, "waking");
  }
  const deadline = Date.now() + PAGE_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!isColumnInStore(columnId)) return false;
    const state = stateOf(columnId);
    if (state === "failed") return false;
    if (state === undefined) {
      try {
        await queryColumnActivity(columnId);
        return true;
      } catch {
        // 読み込み中はまだ応答しない
      }
    }
    await new Promise((resolve) => setTimeout(resolve, PAGE_READY_POLL_MS));
  }
  return true;
}

/** 休止の判定に使う記録（画面外の時間・見送り）。全カラムの作り直しで捨てる */
function createSuspendRecords(isDialogOpen: () => boolean) {
  let tracker = EMPTY_OFFSCREEN_TRACKER;
  /** カラム ID → 休止を見送った時刻 */
  const skippedAt = new Map<string, number>();
  /** 記録を捨てるたびに進める。確認中の休止を取りやめるために使う */
  let generation = 0;

  return {
    skippedAt,
    generation: () => generation,
    since: () => tracker.since,
    track(): void {
      tracker = trackOffscreen(tracker, {
        now: Date.now(),
        columnIds: useAppStore.getState().columns.map((c) => c.id),
        visibleColumnIds: visibleColumnIds(),
        dialogOpen: isDialogOpen(),
        isBuilt: isColumnBuilt,
      });
    },
    /** 画面外の時間を数え直す */
    forget(columnId: string): void {
      const since = { ...tracker.since };
      delete since[columnId];
      tracker = { ...tracker, since };
      skippedAt.delete(columnId);
      queuedByView.delete(columnId);
    },
    stopTracking(): void {
      tracker = EMPTY_OFFSCREEN_TRACKER;
    },
    discard(): void {
      generation += 1;
      tracker = EMPTY_OFFSCREEN_TRACKER;
      skippedAt.clear();
      queuedByView.clear();
    },
  };
}

type SuspendRecords = ReturnType<typeof createSuspendRecords>;

/** 確認を待つ間に条件が変わっていないか */
function stillSuspendable(
  columnId: string,
  deps: ColumnSuspensionDeps,
  records: SuspendRecords,
): boolean {
  const column = useAppStore.getState().columns.find((c) => c.id === columnId);
  records.track();
  const since = records.since()[columnId];
  return (
    isEnabled() &&
    !deps.isDialogOpen() &&
    !deps.isRebuilding() &&
    column !== undefined &&
    canSuspendColumn(column) &&
    !isColumnSuspended(columnId) &&
    !isOnScreen(columnId, visibleColumnIds()) &&
    since !== undefined &&
    Date.now() - since >= SUSPEND_AFTER_OFFSCREEN_MS
  );
}

/** ページの状態を確かめてから閉じる */
async function suspendColumn(
  columnId: string,
  deps: ColumnSuspensionDeps,
  records: SuspendRecords,
): Promise<void> {
  const startedGeneration = records.generation();
  const skip = () => records.skippedAt.set(columnId, Date.now());
  try {
    const activity = await queryColumnActivity(columnId);
    if (activity.hasDraft || activity.playingAudio) {
      skip();
      return;
    }
  } catch (e) {
    logError("columnSuspender:queryColumnActivity")(e);
    skip();
    return;
  }
  // 停止と全カラムの作り直しは世代で分かる
  if (records.generation() !== startedGeneration) return;
  if (!stillSuspendable(columnId, deps, records)) return;
  // 破棄より先に記録する（破棄の通知や異常終了の通知が、休止中として扱えるように）
  useColumnSuspendStore.getState().setState(columnId, "suspended");
  try {
    await removeColumnWebview(columnId);
  } catch (e) {
    logError("columnSuspender:removeColumnWebview")(e);
    skip();
    if (stateOf(columnId) === "suspended") {
      useColumnSuspendStore.getState().clear(columnId);
    }
  }
}

/** 順番待ちのうち次に開き直すカラム。スクロール中は画面に入ったためのものを始めない */
function nextWakeTarget(scrolling: boolean): string | null {
  const waiting = sortByOrder(useAppStore.getState().columns)
    .map((c) => c.id)
    .filter(
      (id) => stateOf(id) === "waking" && !(scrolling && queuedByView.has(id)),
    );
  return pickWakeTarget(waiting, visibleColumnIds());
}

/** スクロールが止まった時点の表示に合わせて、順番待ちを入れ替える */
function requeueByView(): void {
  if (!isEnabled()) return;
  const { setState } = useColumnSuspendStore.getState();
  const visible = visibleColumnIds();
  for (const { id } of useAppStore.getState().columns) {
    const state = stateOf(id);
    const onScreen = isOnScreen(id, visible);
    if (state === "suspended" && onScreen) {
      queuedByView.add(id);
      setState(id, "waking");
    } else if (state === "waking" && !onScreen) {
      if (!queuedByView.has(id) || wakingNow.has(id)) continue;
      queuedByView.delete(id);
      setState(id, "suspended");
    } else if (state === "failed" && !onScreen) {
      // 画面に入り直したときにもう一度開き直せるようにする
      setState(id, "suspended");
    }
  }
}

/** 休止しているすべてのカラムを順番待ちに入れる */
function queueAll(): void {
  const { states, setState } = useColumnSuspendStore.getState();
  queuedByView.clear();
  for (const id of Object.keys(states)) setState(id, "waking");
}

/** 休止の対象でなくなったカラム（デスクトップ通知をオンにしたなど）は開き直す */
function queueIneligible(): void {
  const { setState } = useColumnSuspendStore.getState();
  for (const column of useAppStore.getState().columns) {
    if (canSuspendColumn(column)) continue;
    if (stateOf(column.id) === "suspended") setState(column.id, "waking");
  }
}

/** カラムの作成・作り直し・削除と設定の変更に追従する。解除関数を返す */
function followChanges(
  deps: ColumnSuspensionDeps,
  records: SuspendRecords,
): () => void {
  const unsubscribeBuild = subscribeColumnBuild(({ type, columnId }) => {
    records.forget(columnId);
    // どの経路で作られても、休止中ではなくなる
    if (type === "built") useColumnSuspendStore.getState().clear(columnId);
  });
  const unsubscribeRebuild = deps.subscribeRebuildStart(() => {
    records.discard();
    useColumnSuspendStore.getState().clearAll();
  });
  const unsubscribeApp = useAppStore.subscribe((state, previous) => {
    if (state.columns !== previous.columns) {
      for (const { id } of previous.columns) {
        if (isColumnInStore(id)) continue;
        records.forget(id);
        useColumnSuspendStore.getState().clear(id);
      }
      queueIneligible();
    }
    const wasEnabled = previous.globalSettings.columnSuspendEnabled;
    if (wasEnabled && !state.globalSettings.columnSuspendEnabled) queueAll();
  });
  return () => {
    unsubscribeBuild();
    unsubscribeRebuild();
    unsubscribeApp();
  };
}

/** 1 秒ごとの実行を始める。1 回に行うのは「開き直し」か「休止」のどちらか 1 つ */
export function startColumnSuspension(
  deps: ColumnSuspensionDeps,
): ColumnSuspension {
  recreateColumn = deps.recreate;
  const records = createSuspendRecords(deps.isDialogOpen);
  let busy = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  function nextOperation(): Promise<void> | null {
    const wakeTarget = nextWakeTarget(settleTimer !== undefined);
    if (wakeTarget !== null) return wakeColumn(wakeTarget);
    if (!isEnabled() || deps.isDialogOpen()) return null;
    const candidate = pickSuspendCandidate({
      now: Date.now(),
      columns: useAppStore.getState().columns,
      since: records.since(),
      isSuspended: isColumnSuspended,
      skippedAt: records.skippedAt,
    });
    return candidate === null ? null : suspendColumn(candidate, deps, records);
  }

  function tick(): void {
    if (deps.isRebuilding()) return;
    if (isEnabled()) records.track();
    else records.stopTracking();
    if (busy || wakingNow.size > 0) return;
    const operation = nextOperation();
    if (operation === null) return;
    busy = true;
    void operation
      .catch(logError("columnSuspender:tick"))
      .finally(() => (busy = false));
  }

  const unfollow = followChanges(deps, records);
  const timer = setInterval(tick, TICK_INTERVAL_MS);

  return {
    notifyLayoutChanged() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = undefined;
        requeueByView();
      }, SCROLL_SETTLE_MS);
    },
    stop() {
      clearInterval(timer);
      clearTimeout(settleTimer);
      unfollow();
      records.discard();
      wakingNow.clear();
      recreateColumn = null;
    },
  };
}
