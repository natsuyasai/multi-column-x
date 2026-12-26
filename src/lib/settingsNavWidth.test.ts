import { afterEach, describe, expect, it } from "vitest";
import { isNavCollapsed } from "./settingsNavWidth";
import { ROOT_FONT_BASE_PX, setRootFontPx } from "./uiScale";

describe("isNavCollapsed", () => {
  afterEach(() => setRootFontPx(ROOT_FONT_BASE_PX));

  it("幅が 56rem 未満ならナビを畳む", () => {
    expect(isNavCollapsed(55.9 * 16)).toBe(true);
  });

  it("幅が 56rem ならナビを畳まない", () => {
    expect(isNavCollapsed(56 * 16)).toBe(false);
  });

  it("表示サイズを大きくすると広いウィンドウでも畳む", () => {
    setRootFontPx(20);

    expect(isNavCollapsed(56 * 20 - 1)).toBe(true);
    expect(isNavCollapsed(56 * 20)).toBe(false);
  });
});
