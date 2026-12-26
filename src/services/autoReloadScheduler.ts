import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS, WEBVIEW_LABELS, WEBVIEW_SCRIPTS } from "@/constants/ipc";
import {
  AUTO_STOP_RATE_LIMIT_MAX_MS,
  decideWaitMs,
  detectAutoStop,
  enqueueOnce,
  evaluateSkip,
  mergeAutoStop,
  normalizeAutoReloadAccountMaxStarts,
  pickNextDispatch,
  pruneStarts,
  type AutoStop,
  type QueueEntry,
  type SkipInput,
  type TimelineResponse,
} from "@/lib/autoReloadScheduler";
import { isAutoReloadTarget } from "@/lib/autoReloadTarget";
import {
  normalizeAutoReloadTiming,
  type AutoReloadTiming,
} from "@/lib/autoReloadTiming";
import { isColumnBuilt, subscribeColumnBuild } from "@/lib/columnBuildRegistry";
import {
  refreshAppActivity,
  startAndroidVisibilityWatcher,
} from "@/services/appActivity";
import { useAppStore } from "@/store/useAppStore";
import {
  useAutoReloadStore,
  type AutoReloadPause,
  type ColumnView,
} from "@/store/useAutoReloadStore";

interface TargetSpec {
  columnId: string;
  accountId: string;
  intervalSec: number;
}

interface SchedulerEnv {
  timing: AutoReloadTiming;
  /** 同じアカウントの 60 秒あたりの自動更新の回数（正規化済み）。毎 tick 読む */
  accountMaxStarts: number;
  settings: SkipInput["settings"];
  activity: SkipInput["activity"];
  visibleColumnIds: ReadonlySet<string> | null;
  restoreInProgress: boolean;
}

interface SchedulerDeps {
  now: () => number;
  random: () => number;
  fire: (columnId: string) => void;
  isBuilt: (columnId: string) => boolean;
  getEnv: () => SchedulerEnv;
  publish: (
    view: Record<string, ColumnView>,
    autoStops: Record<string, AutoStop>,
  ) => void;
}

interface Entry {
  spec: TargetSpec;
  /** 次に更新する時刻(ms)。null = WebView 未作成（待ち時間を数え始めていない） */
  dueAt: number | null;
}

function skipInputFor(
  entry: Entry,
  now: number,
  env: SchedulerEnv,
  autoStops: Readonly<Record<string, AutoStop>>,
): SkipInput {
  return {
    now,
    columnId: entry.spec.columnId,
    accountId: entry.spec.accountId,
    settings: env.settings,
    activity: env.activity,
    visibleColumnIds: env.visibleColumnIds,
    autoStops,
  };
}

/**
 * 表示用のビュー。時刻超過は残り 0、見送り中は時刻前でも一時停止を出す。
 * 順番待ち（queued）は「揺らぎありで時刻を過ぎ、見送りも無い」カラム。キューの在否では判定しない
 * （周期変更で時刻が未来に決め直されたカラムはキューに要求が残っていても捨てられるため）
 */
function buildView(
  entries: ReadonlyMap<string, Entry>,
  autoStops: Readonly<Record<string, AutoStop>>,
  now: number,
  env: SchedulerEnv,
): Record<string, ColumnView> {
  const view: Record<string, ColumnView> = {};
  for (const [columnId, entry] of entries) {
    const reason = evaluateSkip(skipInputFor(entry, now, env, autoStops));
    let pause: AutoReloadPause | null = null;
    if (reason !== null) {
      pause =
        reason === "autoStop"
          ? { reason, until: autoStops[entry.spec.accountId]?.until }
          : { reason };
    }
    const overdue = entry.dueAt !== null && entry.dueAt <= now;
    let remaining = entry.spec.intervalSec;
    if (entry.dueAt !== null) {
      remaining = overdue ? 0 : Math.ceil((entry.dueAt - now) / 1000);
    }
    const queued = overdue && pause === null && env.timing === "jitter";
    view[columnId] = { remaining, pause, queued };
  }
  return view;
}

function withoutExpired(
  autoStops: Readonly<Record<string, AutoStop>>,
  now: number,
): Record<string, AutoStop> {
  return Object.fromEntries(
    Object.entries(autoStops).filter(([, stop]) => stop.until > now),
  );
}

/** 時刻が来ているカラムを dueAt の昇順（同時刻なら登録順）で返す */
function dueEntries(entries: ReadonlyMap<string, Entry>, now: number): Entry[] {
  return [...entries.values()]
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.dueAt !== null && now >= entry.dueAt)
    .sort(
      (a, b) =>
        (a.entry.dueAt as number) - (b.entry.dueAt as number) ||
        a.index - b.index,
    )
    .map(({ entry }) => entry);
}

/**
 * 端末の時計が戻ったことを検知する時計。前回より戻っていたら、戻った量(ms)を onRewind へ渡してから
 * 現在時刻を返す。記録済みの時刻をそのままにすると、戻った分だけ更新が止まる。
 * 記録を捨てずに同じだけずらすのは、自動停止と回数制限を保つため。
 */
function createRewindAwareClock(
  now: () => number,
  onRewind: (ms: number, now: number) => void,
): () => number {
  let last = -Infinity;
  return () => {
    const current = now();
    const rewound = last - current;
    last = current;
    if (rewound > 0) onRewind(rewound, current);
    return current;
  };
}

function rewindRecords(
  entries: ReadonlyMap<string, Entry>,
  startsByAccount: Record<string, number[]>,
  ms: number,
): void {
  for (const entry of entries.values()) {
    if (entry.dueAt !== null) entry.dueAt -= ms;
  }
  for (const [accountId, starts] of Object.entries(startsByAccount)) {
    startsByAccount[accountId] = starts.map((t) => t - ms);
  }
}

/**
 * 拒否による停止は「検知から 15 分」なので同じだけずらす。レート制限の期限はサーバーが返した
 * 絶対時刻なのでずらさず（早く再開してしまう）、上限だけを今の時刻で掛け直す。
 */
function rewindStops(
  autoStops: Readonly<Record<string, AutoStop>>,
  ms: number,
  now: number,
): Record<string, AutoStop> {
  return Object.fromEntries(
    Object.entries(autoStops).map(([accountId, stop]) => [
      accountId,
      {
        ...stop,
        until:
          stop.reason === "rateLimit"
            ? Math.min(stop.until, now + AUTO_STOP_RATE_LIMIT_MAX_MS)
            : stop.until - ms,
      },
    ]),
  );
}

/**
 * 自動更新のスケジューラ本体。対象カラム全体を 1 か所で管理する（時計・乱数・発火は deps で差し替え可能）。
 * 見送り中のカラムの dueAt は進めない（条件が外れた時点で時刻を過ぎていれば 1 回だけ更新する）。
 */
export function createAutoReloadScheduler(deps: SchedulerDeps) {
  let entries = new Map<string, Entry>();
  let queue: QueueEntry[] = [];
  let lastStartAt: number | null = null;
  const startsByAccount: Record<string, number[]> = {};
  let autoStops: Record<string, AutoStop> = {};

  const currentTime = createRewindAwareClock(deps.now, (ms, now) => {
    rewindRecords(entries, startsByAccount, ms);
    autoStops = rewindStops(autoStops, ms, now);
    if (lastStartAt !== null) lastStartAt -= ms;
  });

  const decide = (spec: TargetSpec, timing = deps.getEnv().timing): number =>
    currentTime() + decideWaitMs(spec.intervalSec, timing, deps.random);

  function publish(): void {
    const now = currentTime();
    deps.publish(buildView(entries, autoStops, now, deps.getEnv()), {
      ...autoStops,
    });
  }

  function removeFromQueue(columnId: string): void {
    queue = queue.filter((q) => q.columnId !== columnId);
  }

  function dispatch(now: number, env: SchedulerEnv): void {
    const result = pickNextDispatch({
      queue,
      now,
      lastStartAt,
      startsByAccount,
      accountMaxStarts: env.accountMaxStarts,
      isEligible: (q) => {
        const entry = entries.get(q.columnId);
        return (
          entry !== undefined &&
          entry.dueAt !== null &&
          entry.dueAt <= now &&
          deps.isBuilt(q.columnId) &&
          evaluateSkip(skipInputFor(entry, now, env, autoStops)) === null
        );
      },
    });
    queue = result.remaining;
    if (result.next === null) return;
    const entry = entries.get(result.next.columnId);
    if (entry === undefined) return;
    deps.fire(entry.spec.columnId);
    lastStartAt = now;
    startsByAccount[entry.spec.accountId] = [
      ...pruneStarts(startsByAccount[entry.spec.accountId] ?? [], now),
      now,
    ];
    entry.dueAt = decide(entry.spec, "jitter");
  }

  function handleDue(entry: Entry, now: number, env: SchedulerEnv): void {
    const { columnId, accountId } = entry.spec;
    if (env.restoreInProgress || !deps.isBuilt(columnId)) {
      entry.dueAt = decide(entry.spec);
      return;
    }
    if (evaluateSkip(skipInputFor(entry, now, env, autoStops)) !== null) return;
    if (env.timing === "strict") {
      deps.fire(columnId);
      entry.dueAt = decide(entry.spec, "strict");
      return;
    }
    queue = enqueueOnce(queue, { columnId, accountId, enqueuedAt: now });
  }

  return {
    /** store の columns から導いた対象一覧で置き換える */
    setTargets(specs: readonly TargetSpec[]): void {
      const next = new Map<string, Entry>();
      for (const spec of specs) {
        const prev = entries.get(spec.columnId);
        if (prev === undefined) {
          next.set(spec.columnId, {
            spec,
            dueAt: deps.isBuilt(spec.columnId) ? decide(spec) : null,
          });
        } else if (
          prev.spec.intervalSec !== spec.intervalSec ||
          prev.spec.accountId !== spec.accountId
        ) {
          next.set(spec.columnId, {
            spec,
            dueAt: prev.dueAt === null ? null : decide(spec),
          });
        } else {
          next.set(spec.columnId, prev);
        }
      }
      entries = next;
      queue = queue.filter((q) => entries.has(q.columnId));
      publish();
    },

    /** WebView の作成完了: 最初の待ち時間を決める */
    markBuilt(columnId: string): void {
      const entry = entries.get(columnId);
      if (entry === undefined) return;
      entry.dueAt = decide(entry.spec);
      removeFromQueue(columnId);
      publish();
    },

    /** WebView の破棄: 待ち時間を数えるのをやめる */
    markGone(columnId: string): void {
      const entry = entries.get(columnId);
      if (entry === undefined) return;
      entry.dueAt = null;
      removeFromQueue(columnId);
      publish();
    },

    /** 手動更新: そのカラムの待ち時間を決め直し、順番待ちの同じカラムの要求を取り除く */
    resetColumn(columnId: string): void {
      const entry = entries.get(columnId);
      removeFromQueue(columnId);
      if (entry === undefined) return;
      entry.dueAt = decide(entry.spec);
      publish();
    },

    /** 全対象カラムの待ち時間を決め直し、順番待ちを空にする */
    resetAll(): void {
      queue = [];
      for (const entry of entries.values()) {
        if (entry.dueAt !== null) entry.dueAt = decide(entry.spec);
      }
      publish();
    },

    /** タイムライン応答から自動停止を判定する */
    ingestTimelineResponse(accountId: string, res: TimelineResponse): void {
      const now = currentTime();
      const detected = detectAutoStop(res, now);
      if (detected === null) return;
      const current = autoStops[accountId];
      autoStops = {
        ...autoStops,
        [accountId]: mergeAutoStop(
          current !== undefined && current.until > now ? current : undefined,
          detected,
        ),
      };
      publish();
    },

    /** 1 秒ごと */
    tick(): void {
      const now = currentTime();
      const env = deps.getEnv();
      autoStops = withoutExpired(autoStops, now);
      for (const entry of dueEntries(entries, now)) handleDue(entry, now, env);
      if (env.timing === "jitter") {
        dispatch(now, env);
      } else {
        queue = [];
      }
      deps.publish(buildView(entries, autoStops, now, env), {
        ...autoStops,
      });
    },
  };
}

function fire(columnId: string): void {
  void invoke(IPC_COMMANDS.EVAL_IN_WEBVIEW, {
    label: WEBVIEW_LABELS.column(columnId),
    script: WEBVIEW_SCRIPTS.TRIGGER_RELOAD,
  }).catch(() => {});
}

function getEnv(): SchedulerEnv {
  const { globalSettings, restoreInProgress } = useAppStore.getState();
  const { activity, visibleColumnIds } = useAutoReloadStore.getState();
  return {
    timing: normalizeAutoReloadTiming(globalSettings.autoReloadTiming),
    accountMaxStarts: normalizeAutoReloadAccountMaxStarts(
      globalSettings.autoReloadAccountMaxStarts,
    ),
    settings: {
      skipWhenInactive: globalSettings.autoReloadSkipWhenInactive,
      skipWhenMinimized: globalSettings.autoReloadSkipWhenMinimized,
      skipHidden: globalSettings.autoReloadSkipHiddenColumns,
    },
    activity,
    visibleColumnIds,
    restoreInProgress,
  };
}

export const autoReloadScheduler = createAutoReloadScheduler({
  now: () => Date.now(),
  random: () => Math.random(),
  fire,
  isBuilt: isColumnBuilt,
  getEnv,
  publish: (view, autoStops) =>
    useAutoReloadStore.getState().setSnapshot(view, autoStops),
});

const TICK_INTERVAL_MS = 1000;

function toTargets(): TargetSpec[] {
  return useAppStore
    .getState()
    .columns.filter(isAutoReloadTarget)
    .map((c) => ({
      columnId: c.id,
      accountId: c.accountId,
      intervalSec: c.settings.autoReloadInterval,
    }));
}

// 回数（accountMaxStarts）はここに入れない。入れると変更のたびに resetAll が走り、
// 全カラムの待ち時間が振り直され順番待ちも空になる。回数は毎 tick getEnv で読むだけで次の判定から効く。
function settingsKey(): string {
  const g = useAppStore.getState().globalSettings;
  return [
    normalizeAutoReloadTiming(g.autoReloadTiming),
    g.autoReloadSkipWhenInactive,
    g.autoReloadSkipWhenMinimized,
    g.autoReloadSkipHiddenColumns,
  ].join("|");
}

const DEFAULT_ACTIVITY = { appActive: true, minimized: false };

/**
 * デスクトップで見送り設定（非アクティブ・最小化）のどちらかが有効なときだけ、活動状態を読み直す。
 * tick の直前に await するための Promise を返す。不要なら null。
 * Android は startAndroidVisibilityWatcher が常時流すのでここでは何もしない。
 */
function refreshActivityIfNeeded(): Promise<void> | null {
  const { isMobile, globalSettings } = useAppStore.getState();
  if (isMobile) return null;
  if (
    globalSettings.autoReloadSkipWhenInactive ||
    globalSettings.autoReloadSkipWhenMinimized
  ) {
    return refreshAppActivity();
  }
  const { activity, setActivity } = useAutoReloadStore.getState();
  if (
    activity.appActive !== DEFAULT_ACTIVITY.appActive ||
    activity.minimized !== DEFAULT_ACTIVITY.minimized
  ) {
    setActivity(DEFAULT_ACTIVITY);
  }
  return null;
}

let runtimeUsers = 0;
let stopRuntime: (() => void) | null = null;

function startRuntime(): () => void {
  let lastColumns = useAppStore.getState().columns;
  let lastSettingsKey = settingsKey();
  const unsubscribeApp = useAppStore.subscribe((state) => {
    if (state.columns !== lastColumns) {
      lastColumns = state.columns;
      autoReloadScheduler.setTargets(toTargets());
    }
    const key = settingsKey();
    if (key !== lastSettingsKey) {
      lastSettingsKey = key;
      autoReloadScheduler.resetAll();
    }
  });
  const unsubscribeBuild = subscribeColumnBuild((event) => {
    if (event.type === "built") autoReloadScheduler.markBuilt(event.columnId);
    else autoReloadScheduler.markGone(event.columnId);
  });

  const stopVisibilityWatcher = useAppStore.getState().isMobile
    ? startAndroidVisibilityWatcher()
    : null;

  autoReloadScheduler.setTargets(toTargets());
  for (const column of useAppStore.getState().columns) {
    if (isColumnBuilt(column.id)) autoReloadScheduler.markBuilt(column.id);
  }

  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight) return;
    const refresh = refreshActivityIfNeeded();
    if (refresh === null) {
      autoReloadScheduler.tick();
      return;
    }
    inFlight = true;
    void refresh
      .catch(() => {})
      .then(() => autoReloadScheduler.tick())
      .finally(() => {
        inFlight = false;
      });
  }, TICK_INTERVAL_MS);

  return () => {
    clearInterval(timer);
    stopVisibilityWatcher?.();
    unsubscribeApp();
    unsubscribeBuild();
  };
}

/**
 * App から呼ぶ。購読と tick を開始し、解除関数を返す。
 * 開発ビルドの StrictMode で二重に呼ばれても購読・tick は 1 組だけにする。
 */
export function startAutoReloadRuntime(): () => void {
  runtimeUsers += 1;
  if (runtimeUsers === 1) stopRuntime = startRuntime();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    runtimeUsers -= 1;
    if (runtimeUsers === 0) {
      stopRuntime?.();
      stopRuntime = null;
    }
  };
}
