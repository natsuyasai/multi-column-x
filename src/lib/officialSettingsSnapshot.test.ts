import { describe, expect, it } from "vitest";
import {
  acceptOfficialSettingsReport,
  sanitizeOfficialSettingsSnapshot,
} from "./officialSettingsSnapshot";

const run = (value: unknown) =>
  sanitizeOfficialSettingsSnapshot(JSON.stringify(value));

describe("sanitizeOfficialSettingsSnapshot", () => {
  it("JSON として不正な文字列ならnullを返す", () => {
    expect(sanitizeOfficialSettingsSnapshot("{not json")).toBeNull();
  });

  it("オブジェクトでない値やnullならnullを返す", () => {
    expect(run(null)).toBeNull();
    expect(run(42)).toBeNull();
    expect(run("text")).toBeNull();
  });

  it("ホワイトリスト外のlocalキーは取り除き、許可キーだけを残す", () => {
    const out = run({
      local: { themeColor: "blue", scale: "big", autoPollNewTweets: false },
      nightMode: "2",
    });
    expect(JSON.parse(out as string)).toEqual({
      local: { themeColor: "blue", autoPollNewTweets: false },
      nightMode: "2",
    });
  });

  it("nightMode が許可値(0/1/2/null)以外なら出力から省く", () => {
    const out = run({ local: {}, nightMode: "2; domain=evil" });
    expect(JSON.parse(out as string)).toEqual({ local: {} });
  });

  it("nightMode がnullならnullのまま残す", () => {
    const out = run({ local: {}, nightMode: null });
    expect(JSON.parse(out as string)).toEqual({ local: {}, nightMode: null });
  });

  it("localがオブジェクトでなければ空のlocalにする", () => {
    const out = run({ local: "x", nightMode: "0" });
    expect(JSON.parse(out as string)).toEqual({ local: {}, nightMode: "0" });
  });

  it("真偽値の設定に真偽値以外が入っていたら、そのキーは配布しない", () => {
    const out = run({
      local: {
        shouldAutoTagLocation: "true",
        reducedMotionEnabled: 1,
        highContrastEnabled: null,
        autoPollNewTweets: { on: true },
        shouldAutoPlayGif: false,
      },
    });
    expect(JSON.parse(out as string)).toEqual({
      local: { shouldAutoPlayGif: false },
    });
  });

  it.each([42, null, {}, "", "a b", "x".repeat(33), '"};alert(1)//'])(
    "テーマの色が色の名前の形でなければ配布しない（%j）",
    (themeColor) => {
      const out = run({ local: { themeColor } });
      expect(JSON.parse(out as string)).toEqual({ local: {} });
    },
  );
});

describe("acceptOfficialSettingsReport", () => {
  const accounts = [{ id: "acc-1" }, { id: "acc-2" }];
  const snapshot = JSON.stringify({ local: { themeColor: "blue500" } });

  it("登録済みのアカウントからの報告は検証済みのスナップショットを返す", () => {
    expect(
      acceptOfficialSettingsReport({ accountId: "acc-1", snapshot }, accounts),
    ).toBe(snapshot);
  });

  it("登録に無いアカウントからの報告は配布しない", () => {
    for (const accountId of ["", "unknown"]) {
      expect(
        acceptOfficialSettingsReport({ accountId, snapshot }, accounts),
      ).toBeNull();
    }
  });

  it("スナップショットが不正なら配布しない", () => {
    expect(
      acceptOfficialSettingsReport(
        { accountId: "acc-1", snapshot: "{" },
        accounts,
      ),
    ).toBeNull();
  });
});
