import { describe, expect, it } from "vitest";
import {
  AUTO_RELOAD_INTERVAL_RANGE,
  SWIPE_AREA_HEIGHT_RANGE,
  toIntegerInRange,
} from "./numericRanges";

// @types/node を入れていないため、型なしの動的 import で fs を読み込む（Vitest は Node 上で動く）
const nodeFs = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as {
  readFileSync: (path: string, encoding: "utf-8") => string;
};
const settingsRs = readFileSync("src-tauri/src/commands/settings.rs", "utf-8");

function rustRange(name: string) {
  const match = new RegExp(`const ${name}: .*= (\\d+)\\.\\.=(\\d+);`).exec(
    settingsRs,
  );
  if (!match) throw new Error(`${name} が見つからない`);
  return { min: Number(match[1]), max: Number(match[2]) };
}

describe("toIntegerInRange", () => {
  const range = { min: 10, max: 20 };

  it.each([
    [15, 15],
    [10, 10],
    [20, 20],
    [15.5, 16],
    [9.4, 10],
    [20.4, 20],
    [-5, 10],
    [Infinity, 20],
    [-Infinity, 10],
    [NaN, 10],
  ])("%d は %i になる", (value, expected) => {
    expect(toIntegerInRange(value, range)).toBe(expected);
  });
});

describe("Rust 側の範囲との一致", () => {
  it("自動更新の間隔の範囲が一致する", () => {
    expect(AUTO_RELOAD_INTERVAL_RANGE).toEqual(
      rustRange("AUTO_RELOAD_INTERVAL_RANGE"),
    );
  });

  it("スワイプ領域の高さの範囲が一致する", () => {
    expect(SWIPE_AREA_HEIGHT_RANGE).toEqual(
      rustRange("SWIPE_AREA_HEIGHT_RANGE"),
    );
  });
});
