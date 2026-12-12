import { describe, expect, it } from "vitest";
import {
  POPUP_WINDOW_BOUNDS_MODES,
  normalizePopupWindowBoundsMode,
} from "./popupWindowBoundsMode";

describe("ポップアップの位置とサイズの選択肢", () => {
  it("メインウィンドウに合わせる・前回の位置とサイズを復元の順に並ぶ", () => {
    expect(POPUP_WINDOW_BOUNDS_MODES).toEqual(["fixed", "restore"]);
  });
});

describe("保存値がメインウィンドウに合わせるか復元のときはその値になる", () => {
  it.each(["fixed", "restore"] as const)("%s はそのまま返る", (value) => {
    expect(normalizePopupWindowBoundsMode(value)).toBe(value);
  });
});

describe("未知の値が保存されている場合はメインウィンドウに合わせるとして扱う", () => {
  it.each([
    ["空文字", ""],
    ["未知の文字列", "unknown"],
    ["大文字の値", "RESTORE"],
    ["数値", 1],
    ["null", null],
    ["undefined", undefined],
    ["オブジェクト", { mode: "restore" }],
  ])("%s のときメインウィンドウに合わせるになる", (_label, value) => {
    expect(normalizePopupWindowBoundsMode(value)).toBe("fixed");
  });
});
