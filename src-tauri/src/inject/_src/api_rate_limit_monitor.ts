// src-tauri/src/inject/_src/api_rate_limit_monitor.ts
//
// X内部API（GraphQL/v1.1）のXHR・fetchレスポンスヘッダに含まれる
// x-rate-limit-limit / x-rate-limit-remaining / x-rate-limit-reset を監視し、
// Rust側へ report_api_rate_limit で通知する。
// 刷新前のXはXHRのみだった。新しいXはタイムライン取得（HomeTimeline・HomeLatestTimelineQuery・
// ListTimeline・NotificationsTimeline・SearchByRawQuery）にfetchを使うため、fetchも観測する。

// --- 純粋関数（vitest で単体テストする） ---

/**
 * リクエストURLからレート制限バケットの識別子を抽出する。
 * - GraphQLのURL（pathnameのセグメントに "graphql" を含む）は末尾セグメント（OperationName）を返す
 *   例: /i/api/graphql/T1x2zehUOKCWNpKwZCpnbg/UserTweets → "UserTweets"
 * - それ以外（v1.1系など）は末尾2セグメントを "/" 結合して返す
 *   例: /i/api/1.1/flow/viewer.json → "flow/viewer.json"
 * - セグメントが0個、またはURLパースに失敗した場合はnull
 *
 * urlがroot-relativeパス（例: "/i/api/graphql/xxx/UserTweets"）の場合は
 * baseを基準に解決する。baseの既定値は呼び出し時点の `location.href`。
 */
export function extractBucketKey(
  url: string,
  base: string = location.href,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return null;
  }

  const segments = parsed.pathname.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) return null;

  if (segments.includes("graphql")) {
    return segments[segments.length - 1];
  }

  if (segments.length === 1) {
    return segments[0];
  }

  return segments.slice(-2).join("/");
}

/**
 * XMLHttpRequest.getAllResponseHeaders() が返す形式（\r\n区切り、"key: value"）から
 * レート制限系ヘッダ3種を抽出し数値化する。
 * いずれかが欠けている、または数値変換できない場合はnull。
 */
export function parseRateLimitHeaders(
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
  if (Number.isNaN(limit) || Number.isNaN(remaining) || Number.isNaN(reset)) {
    return null;
  }

  return { limit, remaining, reset };
}

// --- 副作用（import 時に実行される IIFE） ---

interface McxXhr extends XMLHttpRequest {
  __mcxUrl?: string;
}

(function () {
  function isMonitorEnabled(): boolean {
    // 既定（undefined）は後方互換のため有効扱い。
    return window.__multiColumnXConfig?.apiRateLimitMonitorEnabled !== false;
  }

  if (!isMonitorEnabled()) return;

  // Android ネイティブブリッジ（addWebMessageListener で公開される postMessage）へ、
  // 種類（type）と内容を含む JSON 文字列としてメッセージを送る。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function postBridgeMessage(
    bridge: { postMessage: (message: string) => void } | undefined,
    message: Record<string, unknown>,
  ): void {
    bridge?.postMessage(JSON.stringify(message));
  }

  function reportRateLimit(url: string, headersRaw: string): void {
    const bucketKey = extractBucketKey(url, location.href);
    if (!bucketKey) return;
    const parsed = parseRateLimitHeaders(headersRaw);
    if (!parsed) return;

    const invoke =
      window.__TAURI_INTERNALS__?.invoke ??
      window.__TAURI__?.core?.invoke ??
      window.__TAURI__?.invoke;
    if (invoke) {
      // label は渡さない。実際の送信元 WebView（呼び出し元）は Rust 側が
      // caller.label() で判定するため、JS が自己申告する必要も権限も無い。
      invoke("report_api_rate_limit", {
        bucketKey,
        limit: parsed.limit,
        remaining: parsed.remaining,
        reset: parsed.reset,
      }).catch(() => {});
      return;
    }

    // Android: ネイティブ WebView には Tauri IPC が無いため専用ブリッジを使う
    postBridgeMessage(window.__mcxApiRateLimitBridge, {
      type: "reportApiRateLimit",
      payload: JSON.stringify({
        bucketKey,
        limit: parsed.limit,
        remaining: parsed.remaining,
        reset: parsed.reset,
      }),
    });
  }

  if (!window.__xhrRateLimitPatched) {
    window.__xhrRateLimitPatched = true;

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (
      this: McxXhr,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      this.__mcxUrl = typeof url === "string" ? url : url.toString();
      return (
        origOpen as unknown as (
          this: XMLHttpRequest,
          method: string,
          url: string | URL,
          ...rest: unknown[]
        ) => void
      ).call(this, method, url, ...rest);
    } as typeof XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.send = function (
      this: McxXhr,
      ...args: unknown[]
    ) {
      this.addEventListener("load", () => {
        const url = this.__mcxUrl;
        if (typeof url === "string") {
          reportRateLimit(url, this.getAllResponseHeaders());
        }
      });
      return (
        origSend as unknown as (
          this: XMLHttpRequest,
          ...args: unknown[]
        ) => void
      ).apply(this, args);
    } as typeof XMLHttpRequest.prototype.send;
  }

  if (!window.__fetchRateLimitPatched && typeof window.fetch === "function") {
    window.__fetchRateLimitPatched = true;

    const origFetch = window.fetch;
    window.fetch = function (
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const promise = origFetch.call(this, input, init);
      try {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        // 応答のヘッダーだけを読む（本文は読まない・clone しない）。元の Promise はそのまま返す。
        promise.then(
          (response) => {
            try {
              let headersRaw = "";
              response.headers.forEach((value, key) => {
                headersRaw += `${key}: ${value}\r\n`;
              });
              reportRateLimit(url, headersRaw);
            } catch {
              // 観測の失敗で元の通信を壊さない
            }
          },
          () => {},
        );
      } catch {
        // 観測の失敗で元の通信を壊さない
      }
      return promise;
    } as typeof window.fetch;
  }
})();
