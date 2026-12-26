import { describe, expect, it } from "vitest";
import { placePopover } from "./placePopover";

const viewport = { width: 600, height: 400 };
const popover = { width: 200, height: 100 };

describe("placePopover", () => {
  it("アンカーの下に余白を空けて出す", () => {
    const anchor = { left: 50, top: 20, bottom: 60 };
    expect(placePopover(anchor, popover, viewport, 4)).toEqual({
      left: 50,
      top: 64,
    });
  });

  it("下に入らなければ上に出す", () => {
    const anchor = { left: 50, top: 340, bottom: 380 };
    expect(placePopover(anchor, popover, viewport, 4).top).toBe(236);
  });

  it("上にも下にも入らなければ画面内へ丸める", () => {
    const anchor = { left: 50, top: 80, bottom: 120 };
    const tall = { width: 200, height: 350 };
    expect(placePopover(anchor, tall, viewport, 4).top).toBe(50);
  });

  it("右端からはみ出す場合は画面内へ寄せる", () => {
    const anchor = { left: 550, top: 20, bottom: 60 };
    expect(placePopover(anchor, popover, viewport, 4).left).toBe(400);
  });

  it("画面より大きい場合は左上を0にする", () => {
    const anchor = { left: 50, top: 20, bottom: 60 };
    const huge = { width: 700, height: 500 };
    expect(placePopover(anchor, huge, viewport, 4)).toEqual({
      left: 0,
      top: 0,
    });
  });
});
