import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import { createAutoReloadScheduler } from "@/services/autoReloadScheduler";
import {
  countLabel,
  createSeededRandom,
  maxOverlap,
  simulateAutoReload,
  type SimulationInput,
} from "./autoReloadTimingSimulation";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

function input(overrides: Partial<SimulationInput> = {}): SimulationInput {
  return {
    timing: "jitter",
    columnCount: 5,
    intervalSec: 60,
    accountMaxStarts: 4,
    seed: 1,
    durationSec: 180,
    ...overrides,
  };
}

describe("自動更新のタイミングの計算", () => {
  it("厳密では同時に数え始めた全カラムが周期ごとに同時に更新される", () => {
    const columns = simulateAutoReload(input({ timing: "strict" }));
    expect(columns).toHaveLength(5);
    for (const column of columns) {
      expect(column.reloads).toEqual([60, 120, 180]);
      expect(column.waits).toEqual([]);
    }
    expect(maxOverlap(columns)).toBe(5);
  });

  it("更新予定を過ぎてから更新されるまでの間は待機の期間になる", () => {
    const columns = simulateAutoReload(input({ seed: 3, durationSec: 600 }));
    const waits = columns.flatMap((c) => c.waits);
    expect(waits.length).toBeGreaterThan(0);
    for (const column of columns) {
      for (const wait of column.waits) {
        for (let sec = wait.from; sec < wait.to; sec += 1) {
          expect(column.states[sec]).toEqual({ remaining: 0, queued: true });
          expect(column.reloads).not.toContain(sec);
        }
        // 待機が終わるのは更新した判定のとき（終端まで待機が続く場合を除く）
        if (wait.to < column.states.length) {
          expect(column.reloads).toContain(wait.to);
          expect(column.states[wait.to].queued).toBe(false);
        }
      }
      // 待機は states の queued の連続区間だけ
      const queuedSecs = column.states.flatMap((s, sec) =>
        s.queued ? [sec] : [],
      );
      const waitSecs = column.waits.flatMap((w) =>
        Array.from({ length: w.to - w.from }, (_, i) => w.from + i),
      );
      expect(waitSecs).toEqual(queuedSecs);
    }
  });

  it("予定を過ぎた最初の判定で更新されたカラムには待機の期間が無い", () => {
    // 1 カラムだけなら順番待ちにならず、予定の判定でそのまま更新される
    const [column] = simulateAutoReload(input({ columnCount: 1, seed: 7 }));
    expect(column.reloads.length).toBeGreaterThan(0);
    expect(column.waits).toEqual([]);
    expect(column.states.every((s) => !s.queued)).toBe(true);
  });

  it("待機していないカラムのカウント表示は次の更新までの残り秒数になる", () => {
    const [column] = simulateAutoReload(input({ timing: "strict" }));
    expect(countLabel(column.states[30], "待機")).toBe("30s");
    expect(countLabel({ remaining: 0, queued: true }, "待機")).toBe("待機");
  });

  it("ちょうど5秒離れた2件は重なりに数えない", () => {
    const column = (reloads: number[]) => ({ reloads, states: [], waits: [] });
    expect(maxOverlap([column([10]), column([15])])).toBe(1);
    expect(maxOverlap([column([10]), column([14])])).toBe(2);
  });

  it("同じ乱数の種なら同じ結果になり別の種なら変わる", () => {
    const a = simulateAutoReload(input({ seed: 11 }));
    const b = simulateAutoReload(input({ seed: 11 }));
    const c = simulateAutoReload(input({ seed: 12 }));
    expect(b).toEqual(a);
    expect(c.map((col) => col.reloads)).not.toEqual(
      a.map((col) => col.reloads),
    );
  });
});

const T0 = 1_000_000;

/** アプリのスケジューラを 1 秒ごとに動かし、更新時刻と毎秒の表示を集める */
function runRealScheduler(cfg: SimulationInput) {
  let now = T0;
  const random = createSeededRandom(cfg.seed);
  const reloads: Record<string, number[]> = {};
  const views: Record<string, { remaining: number; queued: boolean }>[] = [];
  const scheduler = createAutoReloadScheduler({
    now: () => now,
    random,
    fire: (id) => {
      reloads[id] = [...(reloads[id] ?? []), (now - T0) / 1000];
    },
    isBuilt: () => true,
    getEnv: () => ({
      timing: cfg.timing,
      accountMaxStarts: cfg.accountMaxStarts,
      settings: {
        skipWhenInactive: false,
        skipWhenMinimized: false,
        skipHidden: false,
      },
      activity: { appActive: true, minimized: false },
      visibleColumnIds: null,
      restoreInProgress: false,
    }),
    publish: (view) => {
      views.push(
        Object.fromEntries(
          Object.entries(view).map(([id, v]) => [
            id,
            { remaining: v.remaining, queued: v.queued },
          ]),
        ),
      );
    },
  });
  const ids = Array.from({ length: cfg.columnCount }, (_, i) => `c${i}`);
  scheduler.setTargets(
    ids.map((columnId) => ({
      columnId,
      accountId: "account",
      intervalSec: cfg.intervalSec,
    })),
  );
  for (let sec = 1; sec <= cfg.durationSec; sec += 1) {
    now = T0 + sec * 1000;
    scheduler.tick();
  }
  return { ids, reloads, views };
}

describe("アプリのスケジューラとの一致", () => {
  const cases: SimulationInput[] = [
    input({ timing: "strict" }),
    input({ seed: 1 }),
    input({ seed: 2, columnCount: 8, durationSec: 180 }),
    input({ seed: 5, columnCount: 8, accountMaxStarts: 2, durationSec: 900 }),
    input({ seed: 9, intervalSec: 30, durationSec: 90, columnCount: 6 }),
    input({ seed: 4, intervalSec: 300, durationSec: 900, columnCount: 3 }),
    input({ seed: 13, columnCount: 8, accountMaxStarts: 12 }),
  ];

  it.each(cases)("アプリのスケジューラと同じ時刻に更新される（%o）", (cfg) => {
    const simulated = simulateAutoReload(cfg);
    const real = runRealScheduler(cfg);
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
    real.ids.forEach((id, i) => {
      expect(simulated[i].reloads).toEqual(real.reloads[id] ?? []);
      simulated[i].states.forEach((state, sec) => {
        expect(state).toEqual(real.views[sec][id]);
      });
    });
  });
});
