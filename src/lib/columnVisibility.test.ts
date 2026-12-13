import { describe, expect, it } from "vitest";
import {
  computeDesktopVisibleColumnIds,
  computeMobileVisibleColumnIds,
} from "./columnVisibility";
import { mobileColumnLayout } from "./gridLayout";

describe("computeDesktopVisibleColumnIds", () => {
  it("一部でも表示領域に入るカラムは表示中で完全に外れたカラムは非表示になる", () => {
    const bounds = {
      left: { x: -300, width: 300 }, // 右端がちょうど 0 → 外れている
      partialLeft: { x: -299, width: 300 }, // 1px だけ入る
      inside: { x: 100, width: 300 },
      partialRight: { x: 999, width: 300 }, // 1px だけ入る
      right: { x: 1000, width: 300 }, // 左端がちょうど幅 → 外れている
    };
    const ids = Object.keys(bounds);
    const visible = computeDesktopVisibleColumnIds(ids, bounds, 1000);
    expect([...visible].sort()).toEqual(
      ["inside", "partialLeft", "partialRight"].sort(),
    );
  });
});

describe("computeDesktopVisibleColumnIds（追加直後）", () => {
  it("まだ配置が無いカラムは表示中とみなす", () => {
    const visible = computeDesktopVisibleColumnIds(
      ["a", "new"],
      { a: { x: 5000, width: 300 } },
      1000,
    );
    expect([...visible]).toEqual(["new"]);
  });
});

describe("computeMobileVisibleColumnIds", () => {
  const columns = [1, 2, 3, 4].map((n) => ({ id: `c${n}`, order: n }));
  const layoutOf = (
    activeColumnId: string,
    twoColumnEnabled: boolean,
    windowStartId: string | null = null,
  ) =>
    mobileColumnLayout({
      columns,
      activeColumnId,
      twoColumnEnabled,
      columnCount: 2,
      windowStartId,
      viewportWidth: twoColumnEnabled ? 900 : 400,
      viewportHeight: 800,
    });

  it.each([
    [
      "1列表示でカラムのタブが選ばれている",
      () => layoutOf("c2", false),
      "c2",
      true,
    ],
    [
      "1列表示でカラムのタブが選ばれていない",
      () => layoutOf("c2", false),
      "c3",
      false,
    ],
    [
      "複数列表示で選ばれていないがカラムが表示中の列にある",
      () => layoutOf("c2", true),
      "c3",
      true,
    ],
    [
      "複数列表示でカラムが表示中の列に入っていない",
      () => layoutOf("c2", true),
      "c4",
      false,
    ],
  ])(
    "%sとき表示中かどうかが正しく判定される",
    (_name, layout, id, expected) => {
      expect(computeMobileVisibleColumnIds(layout()).has(id)).toBe(expected);
    },
  );
});
