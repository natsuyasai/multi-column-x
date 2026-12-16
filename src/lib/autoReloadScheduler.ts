// 利用ガイドの図（src/lib/autoReloadTimingSimulation.ts）もこのファイルを import する。react / tauri / store に依存する値の import を足さないこと（型の import は可）。
import { getRateLimitSeverity } from "@/lib/apiRateLimit";
import { isAutoReloadTarget } from "@/lib/autoReloadTarget";
import type { AutoReloadTiming } from "@/lib/autoReloadTiming";
import type { Column } from "@/types";

const AUTO_RELOAD_JITTER_RATIO = 0.2;

/** 次の自動更新までの待ち時間(ms)。strict は周期ちょうど。jitter は周期の 80%〜120%（random は [0,1)）。 */
export function decideWaitMs(
  intervalSec: number,
  timing: AutoReloadTiming,
  random: () => number,
): number {
  const base = intervalSec * 1000;
  if (timing === "strict") return base;
  return Math.round(
    base *
      (1 - AUTO_RELOAD_JITTER_RATIO + 2 * AUTO_RELOAD_JITTER_RATIO * random()),
  );
}

// --- 見送り ---
export type SkipReason = "autoStop" | "minimized" | "inactive" | "hidden";
type AutoStopReason = "rateLimit" | "denied";
export interface AutoStop {
  until: number;
  reason: AutoStopReason;
}
export interface SkipInput {
  now: number;
  columnId: string;
  accountId: string;
  settings: {
    skipWhenInactive: boolean;
    skipWhenMinimized: boolean;
    skipHidden: boolean;
  };
  activity: { appActive: boolean; minimized: boolean };
  /** null = 判定材料が無い（全カラム表示中とみなす） */
  visibleColumnIds: ReadonlySet<string> | null;
  autoStops: Readonly<Record<string, AutoStop>>;
}

/** 見送りの理由。複数あるときの優先順は 自動停止 > 最小化 > 非アクティブ > 非表示。無ければ null。 */
export function evaluateSkip(input: SkipInput): SkipReason | null {
  const stop = input.autoStops[input.accountId];
  if (stop !== undefined && stop.until > input.now) return "autoStop";
  if (input.settings.skipWhenMinimized && input.activity.minimized) {
    return "minimized";
  }
  if (input.settings.skipWhenInactive && !input.activity.appActive) {
    return "inactive";
  }
  if (
    input.settings.skipHidden &&
    input.visibleColumnIds !== null &&
    !input.visibleColumnIds.has(input.columnId)
  ) {
    return "hidden";
  }
  return null;
}

// --- 順番待ち（揺らぎあり） ---
export interface QueueEntry {
  columnId: string;
  accountId: string;
  enqueuedAt: number;
}

/** 同じカラムが既に居れば何もしない（順番待ちに 2 件入れない） */
export function enqueueOnce(
  queue: readonly QueueEntry[],
  entry: QueueEntry,
): QueueEntry[] {
  if (queue.some((e) => e.columnId === entry.columnId)) return [...queue];
  return [...queue, entry];
}

export const AUTO_RELOAD_MIN_START_GAP_MS = 5_000;
export const AUTO_RELOAD_ACCOUNT_WINDOW_MS = 60_000;
/** 同じアカウントの 60 秒あたりの自動更新の回数。既定・最小・最大（上限 12 は、5 秒以上空ける制限で 60 秒に 12 回より多くは始められないため）。
 * Rust の AUTO_RELOAD_ACCOUNT_MAX_STARTS_*（src-tauri/src/commands/settings.rs）と同じ値にすること。 */
const AUTO_RELOAD_ACCOUNT_MAX_STARTS_DEFAULT = 4;
export const AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN = 1;
export const AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX = 12;

/**
 * 保存値などの不明な値を回数として正規化する。有限の数値は四捨五入して 1〜12 に収め、
 * それ以外（文字列・null・真偽値・配列・NaN・無限大）は既定の 4。Rust の normalize_auto_reload_account_max_starts と同じ結果にすること。
 */
export function normalizeAutoReloadAccountMaxStarts(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return AUTO_RELOAD_ACCOUNT_MAX_STARTS_DEFAULT;
  }
  return Math.min(
    AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX,
    Math.max(AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN, Math.round(value)),
  );
}
/** 揺らぎあり: 全カラム更新の開始間隔 */
export const RELOAD_ALL_START_GAP_MS = 2_000;
/** 揺らぎあり: 全カラム更新の完了後に受け付けない時間 */
export const RELOAD_ALL_COOLDOWN_MS = 30_000;
/** 一斉読み込み（起動・再認証・拡張機能の変更・バックアップ復元・全 WebView 再読み込み）の開始間隔 */
export const BULK_LOAD_GAP_MS = 1_000;

/** 窓の外の開始時刻を捨てる（now - t < 窓 のものだけ残す） */
export function pruneStarts(starts: readonly number[], now: number): number[] {
  return starts.filter((t) => now - t < AUTO_RELOAD_ACCOUNT_WINDOW_MS);
}

export interface DispatchResult {
  next: QueueEntry | null;
  remaining: QueueEntry[];
  dropped: QueueEntry[];
}

function isOverAccountQuota(
  args: {
    now: number;
    startsByAccount: Readonly<Record<string, readonly number[]>>;
    accountMaxStarts: number;
  },
  entry: QueueEntry,
): boolean {
  const recent = pruneStarts(
    args.startsByAccount[entry.accountId] ?? [],
    args.now,
  );
  return recent.length >= args.accountMaxStarts;
}

/**
 * キューの先頭から順に見て、最初に実行できる 1 件を選ぶ。
 * - 直前の開始から 5 秒未満なら何も選ばない。
 * - isEligible が false の要求は捨てる（dropped。カラム削除・見送り中・未作成など。条件が戻れば tick が入れ直す）。
 * - そのアカウントの直近 60 秒の開始が accountMaxStarts 回以上なら飛ばして順番待ちのまま残す（他アカウントは先へ進める）。
 */
export function pickNextDispatch(args: {
  queue: readonly QueueEntry[];
  now: number;
  lastStartAt: number | null;
  startsByAccount: Readonly<Record<string, readonly number[]>>;
  /** 同じアカウントの 60 秒あたりの回数（設定値。呼び出し側で正規化済み） */
  accountMaxStarts: number;
  isEligible: (entry: QueueEntry) => boolean;
}): DispatchResult {
  if (
    args.lastStartAt !== null &&
    args.now - args.lastStartAt < AUTO_RELOAD_MIN_START_GAP_MS
  ) {
    return { next: null, remaining: [...args.queue], dropped: [] };
  }
  const dropped: QueueEntry[] = [];
  const remaining: QueueEntry[] = [];
  let next: QueueEntry | null = null;
  for (const entry of args.queue) {
    if (next !== null) {
      remaining.push(entry);
    } else if (!args.isEligible(entry)) {
      dropped.push(entry);
    } else if (isOverAccountQuota(args, entry)) {
      remaining.push(entry);
    } else {
      next = entry;
    }
  }
  return { next, remaining, dropped };
}

// --- 自動停止 ---
const AUTO_STOP_DENIED_MS = 15 * 60_000;
const AUTO_STOP_RATE_LIMIT_MAX_MS = 60 * 60_000;

export interface TimelineResponse {
  status: number;
  limit?: number | null;
  remaining?: number | null;
  /** Unix 秒 */
  reset?: number | null;
}

/** 応答から自動停止の要否を決める。429/403 → 15 分。残り < 5% かつ reset が未来 → reset まで（上限 60 分）。両方なら遅い方。 */
export function detectAutoStop(
  res: TimelineResponse,
  now: number,
): AutoStop | null {
  const denied: AutoStop | null =
    res.status === 429 || res.status === 403
      ? { until: now + AUTO_STOP_DENIED_MS, reason: "denied" }
      : null;
  const rateLimit = detectRateLimitStop(res, now);
  if (denied === null) return rateLimit;
  if (rateLimit === null) return denied;
  return rateLimit.until > denied.until ? rateLimit : denied;
}

function detectRateLimitStop(
  res: TimelineResponse,
  now: number,
): AutoStop | null {
  const { limit, remaining, reset } = res;
  if (limit == null || remaining == null || reset == null) return null;
  if (getRateLimitSeverity(remaining, limit) !== "critical") return null;
  const resetMs = reset * 1000;
  if (resetMs <= now) return null;
  return {
    until: Math.min(resetMs, now + AUTO_STOP_RATE_LIMIT_MAX_MS),
    reason: "rateLimit",
  };
}

/** 停止中の再検知は再開予定時刻を遅い方に合わせる（遅い方の reason を採る。同時刻なら新しい方） */
export function mergeAutoStop(
  current: AutoStop | undefined,
  incoming: AutoStop,
): AutoStop {
  if (current === undefined) return incoming;
  return current.until > incoming.until ? current : incoming;
}

/**
 * 揺らぎありのとき、順番待ちや回数制限のために実際の更新間隔が設定の周期より延びうるか。
 * 全体の開始間隔（最低 5 秒 × 対象数）か、同じアカウントの回数制限（窓あたり accountMaxStarts 回）のどちらかが周期を超えると真。
 */
export function shouldShowIntervalNotice(args: {
  timing: AutoReloadTiming;
  intervalSec: number;
  targetCount: number;
  sameAccountCount: number;
  /** 同じアカウントの 60 秒あたりの回数（設定値） */
  accountMaxStarts: number;
}): boolean {
  if (args.timing !== "jitter" || args.intervalSec <= 0) return false;
  const byGap =
    (AUTO_RELOAD_MIN_START_GAP_MS / 1000) * args.targetCount > args.intervalSec;
  const byQuota =
    (args.sameAccountCount / args.accountMaxStarts) *
      (AUTO_RELOAD_ACCOUNT_WINDOW_MS / 1000) >
    args.intervalSec;
  return byGap || byQuota;
}

/** 自動更新の対象カラム（自動更新オン・対応カラム。compose を含む）の数。accountId を渡すとそのアカウントだけ */
export function countTargetColumns(
  columns: readonly Pick<Column, "accountId" | "pageType" | "settings">[],
  accountId?: string,
): number {
  return columns.filter(
    (c) =>
      (accountId === undefined || c.accountId === accountId) &&
      isAutoReloadTarget(c),
  ).length;
}

/** アカウントごとの対象カラム数のうち最大のもの（対象が無ければ 0） */
export function maxTargetColumnsPerAccount(
  columns: readonly Pick<Column, "accountId" | "pageType" | "settings">[],
): number {
  const counts = new Map<string, number>();
  for (const c of columns) {
    if (!isAutoReloadTarget(c)) continue;
    counts.set(c.accountId, (counts.get(c.accountId) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values());
}
