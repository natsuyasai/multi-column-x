// api_rate_limit_monitor.ts の純粋関数の単体テスト
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  extractBucketKey,
  parseRateLimitHeaders,
} from "./api_rate_limit_monitor";

describe("inject/api_rate_limit_monitor の純粋関数", () => {
  describe("extractBucketKey", () => {
    it("graphqlのURLから末尾のOperationNameを抽出できる", () => {
      expect(
        extractBucketKey(
          "https://x.com/i/api/graphql/T1x2zehUOKCWNpKwZCpnbg/UserTweets",
        ),
      ).toBe("UserTweets");
    });

    it("v1.1形式のURLから末尾2セグメントを抽出できる", () => {
      expect(extractBucketKey("https://x.com/i/api/1.1/flow/viewer.json")).toBe(
        "flow/viewer.json",
      );
    });

    it("不正なURLはnullを返す", () => {
      // "not a url" のような文字列はbase指定時にはrelative pathとして
      // 解決できてしまうため、base指定があってもURLとして解決不能な
      // 文字列（無効なホスト表記）を用いる。
      expect(extractBucketKey("http://%")).toBeNull();
    });

    it("パスが空のURLはnullを返す", () => {
      expect(extractBucketKey("https://x.com")).toBeNull();
      expect(extractBucketKey("https://x.com/")).toBeNull();
    });

    it("graphqlセグメントが末尾に近くてもOperationNameを抽出できる", () => {
      expect(
        extractBucketKey(
          "https://x.com/i/api/graphql/abcDEF123/HomeTimeline?foo=bar",
        ),
      ).toBe("HomeTimeline");
    });

    it("root-relativeパスのgraphql形式でもbaseを指定すればOperationNameを抽出できる", () => {
      expect(
        extractBucketKey(
          "/i/api/graphql/T1x2zehUOKCWNpKwZCpnbg/UserTweets",
          "https://x.com/home",
        ),
      ).toBe("UserTweets");
    });

    it("root-relativeパスのv1.1形式でもbaseを指定すれば末尾2セグメントを抽出できる", () => {
      expect(
        extractBucketKey("/i/api/1.1/flow/viewer.json", "https://x.com/home"),
      ).toBe("flow/viewer.json");
    });
  });

  describe("parseRateLimitHeaders", () => {
    it("3つのヘッダが揃っている場合に正しい数値を返す", () => {
      const headersRaw =
        "content-type: application/json\r\n" +
        "x-rate-limit-limit: 500\r\n" +
        "x-rate-limit-remaining: 499\r\n" +
        "x-rate-limit-reset: 1700000000\r\n";
      expect(parseRateLimitHeaders(headersRaw)).toEqual({
        limit: 500,
        remaining: 499,
        reset: 1700000000,
      });
    });

    it("大文字小文字が混在していても抽出できる", () => {
      const headersRaw =
        "X-Rate-Limit-Limit: 150\r\n" +
        "X-Rate-Limit-Remaining: 149\r\n" +
        "X-Rate-Limit-Reset: 1700000100\r\n";
      expect(parseRateLimitHeaders(headersRaw)).toEqual({
        limit: 150,
        remaining: 149,
        reset: 1700000100,
      });
    });

    it("レート制限ヘッダが含まれない場合はnullを返す", () => {
      const headersRaw = "content-type: application/json\r\n";
      expect(parseRateLimitHeaders(headersRaw)).toBeNull();
    });

    it("一部のヘッダのみ含まれる場合はnullを返す", () => {
      const headersRaw =
        "x-rate-limit-limit: 500\r\nx-rate-limit-remaining: 499\r\n";
      expect(parseRateLimitHeaders(headersRaw)).toBeNull();
    });

    it("数値に変換できない値の場合はnullを返す", () => {
      const headersRaw =
        "x-rate-limit-limit: abc\r\n" +
        "x-rate-limit-remaining: 499\r\n" +
        "x-rate-limit-reset: 1700000000\r\n";
      expect(parseRateLimitHeaders(headersRaw)).toBeNull();
    });

    it("空文字列の場合はnullを返す", () => {
      expect(parseRateLimitHeaders("")).toBeNull();
    });
  });
});

describe("inject/api_rate_limit_monitor の fetch の観測", () => {
  const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
    Promise.resolve<unknown>(undefined),
  );
  const originalFetch = window.fetch;
  const RATE = {
    "x-rate-limit-limit": "500",
    "x-rate-limit-remaining": "20",
    "x-rate-limit-reset": "1700000000",
  };
  let fakeFetch: ReturnType<typeof vi.fn>;

  async function load(): Promise<void> {
    vi.resetModules();
    await import("./api_rate_limit_monitor");
  }

  beforeEach(() => {
    invokeMock.mockClear();
    fakeFetch = vi.fn();
    window.fetch = fakeFetch as unknown as typeof window.fetch;
    window.__fetchRateLimitPatched = undefined;
    window.__xhrRateLimitPatched = undefined;
    window.__multiColumnXConfig = undefined;
    window.__TAURI_INTERNALS__ = {
      invoke: invokeMock,
    } as unknown as typeof window.__TAURI_INTERNALS__;
  });

  afterEach(() => {
    window.fetch = originalFetch;
    window.__fetchRateLimitPatched = undefined;
    window.__xhrRateLimitPatched = undefined;
    window.__TAURI_INTERNALS__ = undefined;
    window.__multiColumnXConfig = undefined;
  });

  it("fetch の応答のレート制限ヘッダーを bucketKey 付きで報告する", async () => {
    await load();
    fakeFetch.mockResolvedValue(
      new Response("{}", { status: 200, headers: RATE }),
    );

    await window.fetch("/i/api/graphql/abc/HomeLatestTimelineQuery?v=1");
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledWith("report_api_rate_limit", {
      bucketKey: "HomeLatestTimelineQuery",
      limit: 500,
      remaining: 20,
      reset: 1700000000,
    });
  });

  it("ヘッダーが無い応答は報告しない", async () => {
    await load();
    fakeFetch.mockResolvedValue(new Response("{}", { status: 200 }));

    await window.fetch("/i/api/graphql/abc/HomeTimeline");
    await Promise.resolve();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("元の Promise をそのまま返し、本文は読まない", async () => {
    await load();
    const response = new Response("{}", { status: 200, headers: RATE });
    const promise = Promise.resolve(response);
    fakeFetch.mockReturnValue(promise);

    expect(window.fetch("/i/api/graphql/abc/HomeTimeline")).toBe(promise);
    await promise;
    expect(response.bodyUsed).toBe(false);
  });

  it("通信が失敗しても元の拒否が伝わり、報告はしない", async () => {
    await load();
    fakeFetch.mockRejectedValue(new TypeError("network"));

    await expect(
      window.fetch("/i/api/graphql/abc/HomeTimeline"),
    ).rejects.toThrow("network");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("再読み込みしても二重にパッチせず二重に報告しない", async () => {
    await load();
    const patched = window.fetch;
    await load();
    fakeFetch.mockResolvedValue(
      new Response("{}", { status: 200, headers: RATE }),
    );

    expect(window.fetch).toBe(patched);
    await window.fetch("/i/api/graphql/abc/HomeTimeline");
    await Promise.resolve();
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("監視が無効のときは fetch をパッチしない", async () => {
    window.__multiColumnXConfig = {
      apiRateLimitMonitorEnabled: false,
    } as typeof window.__multiColumnXConfig;
    const before = window.fetch;

    await load();

    expect(window.fetch).toBe(before);
  });
});
