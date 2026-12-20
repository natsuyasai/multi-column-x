import { describe, expect, it } from "vitest";
import { scrollDeltaToReveal } from "@/lib/tabScroll";

describe("scrollDeltaToReveal", () => {
  const container = { left: 0, right: 300 };

  it("右に隠れているときは右端が揃う量を返す", () => {
    expect(scrollDeltaToReveal(container, { left: 300, right: 450 })).toBe(150);
  });

  it("左に隠れているときは負の量を返す", () => {
    expect(scrollDeltaToReveal(container, { left: -150, right: 0 })).toBe(-150);
  });

  it("見えているときは0を返す", () => {
    expect(scrollDeltaToReveal(container, { left: 150, right: 300 })).toBe(0);
  });

  it("表示範囲より広いときは左端を揃える", () => {
    expect(scrollDeltaToReveal(container, { left: 100, right: 500 })).toBe(100);
  });
});
