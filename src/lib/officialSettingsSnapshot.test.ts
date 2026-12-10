import { describe, expect, it } from "vitest";
import { sanitizeOfficialSettingsSnapshot } from "./officialSettingsSnapshot";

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
});
