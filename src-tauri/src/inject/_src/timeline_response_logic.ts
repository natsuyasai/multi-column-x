// src-tauri/src/inject/_src/timeline_response_logic.ts
//
// タイムライン取得（*Timeline の XHR）の応答を、自動更新の自動停止へ報告するかどうかの判定（純粋ロジック）。
// DOM・タイマー・window には依存しない。副作用（IPC の呼び出し）は auto_reload.ts 側に置き、
// このモジュールは import されるだけでは何も実行しない。
// auto_reload.ts からのみ import すること（他エントリから import すると共有チャンクが生じる）。

export interface TimelineResponseReport {
  status: number;
  limit?: number;
  remaining?: number;
  reset?: number;
}

/**
 * XMLHttpRequest.getAllResponseHeaders() が返す形式（\r\n区切り、"key: value"）から
 * x-rate-limit-limit / remaining / reset の3種を数値化して返す。
 * いずれかが欠けている、または有限の数値に変換できない場合は null。
 * api_rate_limit_monitor.ts の parseRateLimitHeaders と同じ規則（そちらは別エントリで
 * import できないため複製し、等価性は単体テストで固定する）。
 */
export function parseRateLimitHeadersForTimeline(
  headersRaw: string,
): { limit: number; remaining: number; reset: number } | null {
  const headers = new Map<string, string>();
  for (const line of headersRaw.split("\r\n")) {
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    headers.set(key, value);
  }

  const limitRaw = headers.get("x-rate-limit-limit");
  const remainingRaw = headers.get("x-rate-limit-remaining");
  const resetRaw = headers.get("x-rate-limit-reset");
  if (
    limitRaw === undefined ||
    remainingRaw === undefined ||
    resetRaw === undefined
  ) {
    return null;
  }

  const limit = Number(limitRaw);
  const remaining = Number(remainingRaw);
  const reset = Number(resetRaw);
  if (
    !Number.isFinite(limit) ||
    !Number.isFinite(remaining) ||
    !Number.isFinite(reset)
  ) {
    return null;
  }

  return { limit, remaining, reset };
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * 報告するかを決めて内容を作る。
 * - status が無い・整数でない・0（error / abort / timeout）・範囲外は報告しない（null）。
 * - 429 / 403 は常に報告する（ヘッダーが揃っていれば付ける）。
 * - それ以外はレート制限ヘッダーが揃っているときだけ報告する（通常の 200 を毎回送らない）。
 * - ヘッダーの値が非負の整数でないときは、ヘッダーなしとして扱う（Rust 側の型 u32 / u64 に合わせる）。
 */
export function buildTimelineResponseReport(
  status: number | undefined,
  headersRaw: string | undefined,
): TimelineResponseReport | null {
  if (typeof status !== "number" || !Number.isInteger(status)) return null;
  if (status < 100 || status > 599) return null;

  const parsed =
    typeof headersRaw === "string"
      ? parseRateLimitHeadersForTimeline(headersRaw)
      : null;
  const rateLimit =
    parsed &&
    isNonNegativeInteger(parsed.limit) &&
    isNonNegativeInteger(parsed.remaining) &&
    isNonNegativeInteger(parsed.reset)
      ? parsed
      : null;

  const denied = status === 429 || status === 403;
  if (!denied && !rateLimit) return null;

  return rateLimit
    ? {
        status,
        limit: rateLimit.limit,
        remaining: rateLimit.remaining,
        reset: rateLimit.reset,
      }
    : { status };
}
