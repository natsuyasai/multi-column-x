// context_menu.ts の computeContextMenuPosition に対する fast-check プロパティテスト。
// video_long_press_menu.ts の複製は context_menu_position.contract.test.ts が一致を検査する。
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeContextMenuPosition } from "./context_menu";

interface Axis {
  limit: number;
  at: number;
  size: number;
}

// 表示域 → クリック位置（0..表示域） → メニュー寸法 の順に依存させて 1 軸分を生成する
const axisArb = (
  sizeArb: (limit: number, at: number) => fc.Arbitrary<number>,
): fc.Arbitrary<Axis> =>
  fc
    .integer({ min: 0, max: 4000 })
    .chain((limit) =>
      fc
        .integer({ min: 0, max: limit })
        .chain((at) => sizeArb(limit, at).map((size) => ({ limit, at, size }))),
    );

const place = (x: Axis, y: Axis) =>
  computeContextMenuPosition(
    { x: x.at, y: y.at },
    { width: x.size, height: y.size },
    { width: x.limit, height: y.limit },
  );

describe("computeContextMenuPosition プロパティ", () => {
  it("メニューが表示域以下の大きさなら、結果は常に表示域内に収まる", () => {
    const fitsViewportArb = axisArb((limit) =>
      fc.integer({ min: 0, max: limit }),
    );
    fc.assert(
      fc.property(fitsViewportArb, fitsViewportArb, (x, y) => {
        const { left, top } = place(x, y);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left + x.size).toBeLessThanOrEqual(x.limit);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top + y.size).toBeLessThanOrEqual(y.limit);
      }),
    );
  });

  it("クリック位置にそのまま収まるなら、位置はクリック位置のままになる", () => {
    const fitsAtClickArb = axisArb((limit, at) =>
      fc.integer({ min: 0, max: limit - at }),
    );
    fc.assert(
      fc.property(fitsAtClickArb, fitsAtClickArb, (x, y) => {
        expect(place(x, y)).toEqual({ left: x.at, top: y.at });
      }),
    );
  });

  it("メニューが表示域より大きいなら、位置は 0 になる", () => {
    const oversizedArb = axisArb((limit) =>
      fc.integer({ min: limit + 1, max: limit + 4000 }),
    );
    fc.assert(
      fc.property(oversizedArb, oversizedArb, (x, y) => {
        expect(place(x, y)).toEqual({ left: 0, top: 0 });
      }),
    );
  });
});
