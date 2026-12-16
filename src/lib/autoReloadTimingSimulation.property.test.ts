// autoReloadTimingSimulation.ts に対する fast-check プロパティテスト。
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  maxOverlap,
  simulateAutoReload,
  type SimulationInput,
} from "./autoReloadTimingSimulation";

const conditions = fc.record({
  columnCount: fc.integer({ min: 1, max: 8 }),
  intervalSec: fc.constantFrom(30, 60, 300),
  accountMaxStarts: fc.integer({ min: 1, max: 12 }),
  seed: fc.integer({ min: 0, max: 0xffffffff }),
});

function jitter(c: {
  columnCount: number;
  intervalSec: number;
  accountMaxStarts: number;
  seed: number;
}): SimulationInput {
  return { ...c, timing: "jitter", durationSec: c.intervalSec * 3 };
}

describe("揺らぎありの計算 プロパティ", () => {
  it("揺らぎありでは全カラムを通して5秒以上空けて更新される", () => {
    fc.assert(
      fc.property(conditions, (c) => {
        const columns = simulateAutoReload(jitter(c));
        const times = columns
          .flatMap((col) => col.reloads)
          .sort((a, b) => a - b);
        for (let i = 1; i < times.length; i += 1) {
          expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(5);
        }
        expect(maxOverlap(columns)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 100 },
    );
  });

  it("揺らぎありでは60秒あたりの更新が上限を超えない", () => {
    fc.assert(
      fc.property(conditions, (c) => {
        const columns = simulateAutoReload(jitter(c));
        const times = columns.flatMap((col) => col.reloads);
        for (const t of times) {
          const recent = times.filter((u) => u <= t && t - u < 60);
          expect(recent.length).toBeLessThanOrEqual(c.accountMaxStarts);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("揺らぎありの次の更新予定は周期の80%から120%になる", () => {
    fc.assert(
      fc.property(conditions, (c) => {
        const columns = simulateAutoReload(jitter(c));
        const low = Math.ceil(c.intervalSec * 0.8);
        const high = Math.floor(c.intervalSec * 1.2);
        for (const col of columns) {
          // 更新した判定（と開始時）の「次の更新までの残り秒数」が、更新予定までの間隔を表す
          for (const sec of [0, ...col.reloads]) {
            const { remaining } = col.states[sec];
            expect(remaining).toBeGreaterThanOrEqual(low);
            expect(remaining).toBeLessThanOrEqual(high);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
