import { describe, expect, it } from "vitest";
import {
  MEDIA_PREVIEW_MAX_SIZES,
  MEDIA_PREVIEW_MAX_SIZE_PERCENT,
  normalizeMediaPreviewMaxSize,
} from "./mediaPreviewMaxSize";

describe("メディアの拡大表示の最大サイズの選択肢", () => {
  it("小・中・大の順に並び、作業領域に対する割合が40・60・80パーセントになる", () => {
    expect(MEDIA_PREVIEW_MAX_SIZES).toEqual(["small", "medium", "large"]);
    expect(MEDIA_PREVIEW_MAX_SIZE_PERCENT).toEqual({
      small: 40,
      medium: 60,
      large: 80,
    });
  });
});

describe("保存値が小・中・大のどれかのときはその値になる", () => {
  it.each(["small", "medium", "large"] as const)(
    "%s はそのまま返る",
    (value) => {
      expect(normalizeMediaPreviewMaxSize(value)).toBe(value);
    },
  );
});

describe("保存値が小・中・大のいずれでもないときは大になる", () => {
  it.each([
    ["空文字", ""],
    ["未知の文字列", "huge"],
    ["大文字の値", "LARGE"],
    ["数値", 60],
    ["null", null],
    ["undefined", undefined],
    ["オブジェクト", { size: "small" }],
  ])("%s のとき大になる", (_label, value) => {
    expect(normalizeMediaPreviewMaxSize(value)).toBe("large");
  });
});
