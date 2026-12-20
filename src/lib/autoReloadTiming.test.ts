import { describe, expect, it } from "vitest";
import {
  AUTO_RELOAD_TIMINGS,
  normalizeAutoReloadTiming,
} from "./autoReloadTiming";

describe("自動更新のタイミングの選択肢", () => {
  it("揺らぎあり・厳密の順に並ぶ", () => {
    expect(AUTO_RELOAD_TIMINGS).toEqual(["jitter", "strict"]);
  });
});

describe("保存値が揺らぎありか厳密のときはその値になる", () => {
  it.each(["jitter", "strict"] as const)("%s はそのまま返る", (value) => {
    expect(normalizeAutoReloadTiming(value)).toBe(value);
  });
});

describe("未知の値が保存されている場合は揺らぎありとして扱う", () => {
  it.each([
    ["空文字", ""],
    ["未知の文字列", "unknown"],
    ["大文字の値", "STRICT"],
    ["数値", 1],
    ["null", null],
    ["undefined", undefined],
    ["オブジェクト", { mode: "strict" }],
  ])("%s のとき揺らぎありになる", (_label, value) => {
    expect(normalizeAutoReloadTiming(value)).toBe("jitter");
  });
});
