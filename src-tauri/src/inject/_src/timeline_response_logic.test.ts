import { describe, expect, it } from "vitest";
import { parseRateLimitHeaders } from "./api_rate_limit_monitor";
import {
  buildTimelineResponseReport,
  parseRateLimitHeadersForTimeline,
} from "./timeline_response_logic";

function headers(
  limit: string,
  remaining: string,
  reset: string,
  extra = "",
): string {
  return (
    `content-type: application/json\r\n` +
    `x-rate-limit-limit: ${limit}\r\n` +
    `x-rate-limit-remaining: ${remaining}\r\n` +
    `x-rate-limit-reset: ${reset}\r\n${extra}`
  );
}

describe("parseRateLimitHeadersForTimeline", () => {
  it("レート制限ヘッダーが3つ揃っていれば数値化して返す", () => {
    expect(
      parseRateLimitHeadersForTimeline(headers("500", "20", "1700000000")),
    ).toEqual({ limit: 500, remaining: 20, reset: 1700000000 });
  });

  it("ヘッダー名の大文字小文字は区別しない", () => {
    const raw =
      "X-Rate-Limit-Limit: 500\r\nX-Rate-Limit-Remaining: 20\r\nX-Rate-Limit-Reset: 1700000000\r\n";
    expect(parseRateLimitHeadersForTimeline(raw)).toEqual({
      limit: 500,
      remaining: 20,
      reset: 1700000000,
    });
  });

  it("ヘッダーが欠けているか数値でなければnullを返す", () => {
    expect(parseRateLimitHeadersForTimeline("")).toBeNull();
    expect(
      parseRateLimitHeadersForTimeline(
        "x-rate-limit-limit: 500\r\nx-rate-limit-remaining: 20\r\n",
      ),
    ).toBeNull();
    expect(
      parseRateLimitHeadersForTimeline(headers("abc", "20", "1700000000")),
    ).toBeNull();
    expect(
      parseRateLimitHeadersForTimeline(headers("500", "Infinity", "1")),
    ).toBeNull();
  });

  it("API レート制限モニターの解析と同じ入力で同じ結果を返す", () => {
    const inputs = [
      headers("500", "20", "1700000000"),
      headers("150", "0", "1700000900", "x-other: 1\r\n"),
      "X-Rate-Limit-Limit: 15\r\nX-Rate-Limit-Remaining: 3\r\nX-Rate-Limit-Reset: 1700000100\r\n",
      "",
      "garbage",
      "x-rate-limit-limit: 500\r\n",
      headers("abc", "20", "1700000000"),
      headers("500", "", "1700000000").replace("\r\n\r\n", "\r\n"),
    ];
    for (const raw of inputs) {
      expect(parseRateLimitHeadersForTimeline(raw)).toEqual(
        parseRateLimitHeaders(raw),
      );
    }
  });
});

describe("buildTimelineResponseReport", () => {
  it("429は常に報告する", () => {
    expect(buildTimelineResponseReport(429, "")).toEqual({ status: 429 });
  });

  it("403は常に報告する", () => {
    expect(buildTimelineResponseReport(403, undefined)).toEqual({
      status: 403,
    });
  });

  it("429でレート制限ヘッダーが揃っていれば値も付ける", () => {
    expect(
      buildTimelineResponseReport(429, headers("500", "0", "1700000000")),
    ).toEqual({ status: 429, limit: 500, remaining: 0, reset: 1700000000 });
  });

  it("ヘッダーが揃った200は報告する", () => {
    expect(
      buildTimelineResponseReport(200, headers("500", "20", "1700000000")),
    ).toEqual({ status: 200, limit: 500, remaining: 20, reset: 1700000000 });
  });

  it("ヘッダーが無い通常の200は報告しない", () => {
    expect(buildTimelineResponseReport(200, "")).toBeNull();
    expect(buildTimelineResponseReport(200, "content-type: x\r\n")).toBeNull();
    expect(buildTimelineResponseReport(200, undefined)).toBeNull();
  });

  it("ヘッダーが一部しか無い200は報告しない", () => {
    expect(
      buildTimelineResponseReport(200, "x-rate-limit-limit: 500\r\n"),
    ).toBeNull();
  });

  it("500などの他のエラーでヘッダーが無ければ報告しない", () => {
    expect(buildTimelineResponseReport(500, "")).toBeNull();
    expect(buildTimelineResponseReport(404, "")).toBeNull();
  });

  it("statusが無い・0（通信エラー・中断・タイムアウト）は報告しない", () => {
    expect(buildTimelineResponseReport(undefined, "")).toBeNull();
    expect(buildTimelineResponseReport(0, "")).toBeNull();
    expect(
      buildTimelineResponseReport(0, headers("500", "0", "1700000000")),
    ).toBeNull();
  });

  it("statusが整数でない・範囲外の値は報告しない", () => {
    expect(buildTimelineResponseReport(429.5, "")).toBeNull();
    expect(buildTimelineResponseReport(Number.NaN, "")).toBeNull();
    expect(buildTimelineResponseReport(99, "")).toBeNull();
    expect(buildTimelineResponseReport(600, "")).toBeNull();
    expect(
      buildTimelineResponseReport("429" as unknown as number, ""),
    ).toBeNull();
  });

  it("ヘッダーの値が非負の整数でなければヘッダーなしとして扱う", () => {
    expect(
      buildTimelineResponseReport(429, headers("500", "-1", "1700000000")),
    ).toEqual({ status: 429 });
    expect(
      buildTimelineResponseReport(429, headers("500", "1.5", "1700000000")),
    ).toEqual({ status: 429 });
    expect(
      buildTimelineResponseReport(200, headers("500", "-1", "1700000000")),
    ).toBeNull();
  });
});
