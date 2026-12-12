// context_menu.ts と video_long_press_menu.ts は inject 間で import できないため、
// メニューの配置計算を独立に複製している。両者が食い違わないことを格子状の入力で検証する。
import { describe, expect, it } from "vitest";
import { computeContextMenuPosition } from "./context_menu";
import { computeLongPressMenuPosition } from "./video_long_press_menu";

// 収まる・反転する・寄せる・メニューが表示域より大きい、の各境界を含む値
const clicks = [0, 10, 39, 40, 41, 110, 175, 230, 300, 340, 350];
const sizes = [40, 230, 240, 350, 400];
const limits = [60, 340, 350, 600];

describe("メニュー配置計算の複製間の同期", () => {
  it("すべてのクリック位置・メニュー寸法・表示域の組み合わせで配置結果が一致する", () => {
    for (const at of clicks) {
      for (const size of sizes) {
        for (const limit of limits) {
          const horizontal: Parameters<typeof computeContextMenuPosition> = [
            { x: at, y: 0 },
            { width: size, height: 0 },
            { width: limit, height: 0 },
          ];
          const vertical: Parameters<typeof computeContextMenuPosition> = [
            { x: 0, y: at },
            { width: 0, height: size },
            { width: 0, height: limit },
          ];
          for (const args of [horizontal, vertical]) {
            expect(computeLongPressMenuPosition(...args)).toEqual(
              computeContextMenuPosition(...args),
            );
          }
        }
      }
    }
  });
});
