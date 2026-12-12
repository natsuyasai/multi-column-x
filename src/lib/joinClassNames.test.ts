import { describe, expect, it } from "vitest";
import { joinClassNames } from "./joinClassNames";

describe("joinClassNames", () => {
  it("真のクラス名だけを半角スペースで連結する", () => {
    expect(joinClassNames("a", false, "b", undefined, "c")).toBe("a b c");
  });

  it("すべて偽値なら空文字を返す", () => {
    expect(joinClassNames(false, undefined)).toBe("");
  });
});
