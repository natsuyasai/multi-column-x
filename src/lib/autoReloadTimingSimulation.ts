// 利用ガイドの図が使う、自動更新のタイミングの計算（純関数）。
// アプリのスケジューラ（src/services/autoReloadScheduler.ts）の 1 秒ごとの手順を、仮想の時計で再現する。
// 利用ガイドのビルドも import するので、react / tauri / store に依存させないこと。
import {
  AUTO_RELOAD_MIN_START_GAP_MS,
  decideWaitMs,
  enqueueOnce,
  pickNextDispatch,
  pruneStarts,
  type QueueEntry,
} from "@/lib/autoReloadScheduler";
import type { AutoReloadTiming } from "@/lib/autoReloadTiming";

export type SimulationTiming = AutoReloadTiming;

export interface SimulationInput {
  timing: SimulationTiming;
  columnCount: number;
  intervalSec: number;
  /** 同じアカウントの 60 秒あたりの回数（正規化済み） */
  accountMaxStarts: number;
  /** 乱数の種。同じ種なら同じ結果になる */
  seed: number;
  /** 計算する期間（秒）。終端ちょうどの判定も含む */
  durationSec: number;
}

export interface ColumnState {
  /** 次の更新までの残り秒数（待機中は 0） */
  remaining: number;
  /** 更新予定を過ぎてまだ更新されていない（待機） */
  queued: boolean;
}

export interface WaitPeriod {
  from: number;
  to: number;
}

export interface SimulatedColumn {
  /** 更新した時刻(秒) */
  reloads: number[];
  /** 整数秒 s の判定後の状態。index = 秒（0〜durationSec） */
  states: ColumnState[];
  /** 待機の期間 [開始秒, 終了秒)。states の queued の連続区間。終端まで待機が続く場合 to は durationSec + 1 */
  waits: WaitPeriod[];
}

/** 軽量な種つき乱数（mulberry32）。[0, 1) を返す */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ACCOUNT_ID = "account";

interface Runtime {
  input: SimulationInput;
  random: () => number;
  /** 次に更新する時刻(ms)。index = カラムの登録順 */
  dueAt: number[];
  queue: QueueEntry[];
  lastStartAt: number | null;
  starts: number[];
  reloads: number[][];
}

function columnId(index: number): string {
  return `column-${index}`;
}

function nextDueAt(rt: Runtime, now: number, timing: SimulationTiming): number {
  return now + decideWaitMs(rt.input.intervalSec, timing, rt.random);
}

function createRuntime(input: SimulationInput): Runtime {
  const rt: Runtime = {
    input,
    random: createSeededRandom(input.seed),
    dueAt: [],
    queue: [],
    lastStartAt: null,
    starts: [],
    reloads: Array.from({ length: input.columnCount }, () => []),
  };
  for (let i = 0; i < input.columnCount; i += 1) {
    rt.dueAt.push(nextDueAt(rt, 0, input.timing));
  }
  return rt;
}

/** 時刻が来ているカラムの番号を dueAt の昇順（同時刻なら登録順）で返す */
function dueIndexes(rt: Runtime, now: number): number[] {
  return rt.dueAt
    .map((dueAt, index) => ({ dueAt, index }))
    .filter(({ dueAt }) => now >= dueAt)
    .sort((a, b) => a.dueAt - b.dueAt || a.index - b.index)
    .map(({ index }) => index);
}

function recordReload(rt: Runtime, index: number, now: number): void {
  rt.reloads[index].push(now / 1000);
}

function handleDue(rt: Runtime, index: number, now: number): void {
  if (rt.input.timing === "strict") {
    recordReload(rt, index, now);
    rt.dueAt[index] = nextDueAt(rt, now, "strict");
    return;
  }
  rt.queue = enqueueOnce(rt.queue, {
    columnId: columnId(index),
    accountId: ACCOUNT_ID,
    enqueuedAt: now,
  });
}

function dispatch(rt: Runtime, now: number): void {
  const result = pickNextDispatch({
    queue: rt.queue,
    now,
    lastStartAt: rt.lastStartAt,
    startsByAccount: { [ACCOUNT_ID]: rt.starts },
    accountMaxStarts: rt.input.accountMaxStarts,
    isEligible: (entry) => rt.dueAt[indexOf(entry.columnId)] <= now,
  });
  rt.queue = result.remaining;
  if (result.next === null) return;
  const index = indexOf(result.next.columnId);
  recordReload(rt, index, now);
  rt.lastStartAt = now;
  rt.starts = [...pruneStarts(rt.starts, now), now];
  rt.dueAt[index] = nextDueAt(rt, now, "jitter");
}

function indexOf(id: string): number {
  return Number(id.slice("column-".length));
}

/** アプリの 1 秒ごとの判定（tick）と同じ手順 */
function tick(rt: Runtime, now: number): void {
  for (const index of dueIndexes(rt, now)) handleDue(rt, index, now);
  if (rt.input.timing === "jitter") dispatch(rt, now);
  else rt.queue = [];
}

/** 判定後の表示状態（アプリの buildView と同じ。待機 = 揺らぎありで予定を過ぎている） */
function stateOf(rt: Runtime, index: number, now: number): ColumnState {
  const overdue = rt.dueAt[index] <= now;
  return {
    remaining: overdue ? 0 : Math.ceil((rt.dueAt[index] - now) / 1000),
    queued: overdue && rt.input.timing === "jitter",
  };
}

function waitPeriods(states: readonly ColumnState[]): WaitPeriod[] {
  const waits: WaitPeriod[] = [];
  let from: number | null = null;
  states.forEach((state, sec) => {
    if (state.queued && from === null) from = sec;
    if (!state.queued && from !== null) {
      waits.push({ from, to: sec });
      from = null;
    }
  });
  if (from !== null) waits.push({ from, to: states.length });
  return waits;
}

/**
 * 全カラムが同じアカウントで、時刻 0 に同時に数え始めたときの自動更新を、1 秒ごとに durationSec まで計算する。
 * 乱数の呼び出し順もアプリと同じ（開始時にカラム順に 1 回ずつ、その後は更新を決めるたびに 1 回）。
 */
export function simulateAutoReload(input: SimulationInput): SimulatedColumn[] {
  const rt = createRuntime(input);
  const states: ColumnState[][] = Array.from(
    { length: input.columnCount },
    (_, i) => [stateOf(rt, i, 0)],
  );
  for (let sec = 1; sec <= input.durationSec; sec += 1) {
    tick(rt, sec * 1000);
    states.forEach((list, i) => list.push(stateOf(rt, i, sec * 1000)));
  }
  return states.map((list, i) => ({
    reloads: rt.reloads[i],
    states: list,
    waits: waitPeriods(list),
  }));
}

/** 半開区間 [t, t+5 秒) に始まった更新の最大件数（ちょうど 5 秒離れた 2 件は重ならない） */
export function maxOverlap(columns: readonly SimulatedColumn[]): number {
  const windowSec = AUTO_RELOAD_MIN_START_GAP_MS / 1000;
  const times = columns.flatMap((c) => c.reloads);
  let max = 0;
  for (const start of times) {
    const count = times.filter(
      (t) => t >= start && t < start + windowSec,
    ).length;
    max = Math.max(max, count);
  }
  return max;
}

/** カウント表示の文字列。待機は waitLabel、そうでなければ残り秒数（アプリと同じ `{n}s`） */
export function countLabel(state: ColumnState, waitLabel: string): string {
  return state.queued ? waitLabel : `${state.remaining}s`;
}
