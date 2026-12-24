import { describe, expect, it } from "vitest";
import type { Column, PageType } from "@/types";
import {
  decideWaitMs,
  detectAutoStop,
  enqueueOnce,
  countTargetColumns,
  evaluateSkip,
  maxTargetColumnsPerAccount,
  normalizeAutoReloadAccountMaxStarts,
  pickNextDispatch,
  pruneStarts,
  mergeAutoStop,
  shouldShowIntervalNotice,
  type QueueEntry,
  type SkipInput,
} from "./autoReloadScheduler";

const NOW = 1_000_000;

function skipInput(overrides: Partial<SkipInput> = {}): SkipInput {
  return {
    now: NOW,
    columnId: "c1",
    accountId: "a1",
    settings: {
      skipWhenInactive: false,
      skipWhenMinimized: false,
      skipHidden: false,
    },
    activity: { appActive: true, minimized: false },
    visibleColumnIds: null,
    autoStops: {},
    ...overrides,
  };
}

describe("decideWaitMs", () => {
  it("厳密は乱数に関係なく周期ちょうどになる", () => {
    expect(decideWaitMs(60, "strict", () => 0)).toBe(60_000);
    expect(decideWaitMs(60, "strict", () => 0.99)).toBe(60_000);
  });

  it.each([
    [60, 48_000, 72_000],
    [300, 240_000, 360_000],
  ])(
    "揺らぎありの待ち時間は周期の80%から120%の範囲になる（周期%i秒）",
    (interval, min, max) => {
      expect(decideWaitMs(interval, "jitter", () => 0)).toBe(min);
      expect(decideWaitMs(interval, "jitter", () => 0.5)).toBe(interval * 1000);
      expect(
        decideWaitMs(interval, "jitter", () => 0.999999),
      ).toBeLessThanOrEqual(max);
      expect(decideWaitMs(interval, "jitter", () => 0.999999)).toBeGreaterThan(
        interval * 1000,
      );
    },
  );
});

describe("evaluateSkip", () => {
  it("見送る条件が無ければnullになる", () => {
    expect(evaluateSkip(skipInput())).toBeNull();
  });

  it("自動停止中のアカウントのカラムは自動停止で見送られる", () => {
    const input = skipInput({
      autoStops: { a1: { until: NOW + 1, reason: "denied" } },
    });
    expect(evaluateSkip(input)).toBe("autoStop");
  });
});

describe("evaluateSkip（自動停止の期限）", () => {
  it("自動停止の再開予定時刻ちょうどでは見送らない", () => {
    const input = skipInput({
      autoStops: { a1: { until: NOW, reason: "rateLimit" } },
    });
    expect(evaluateSkip(input)).toBeNull();
  });

  it("別アカウントの自動停止は見送りに影響しない", () => {
    const input = skipInput({
      autoStops: { a2: { until: NOW + 1000, reason: "rateLimit" } },
    });
    expect(evaluateSkip(input)).toBeNull();
  });
});

describe("evaluateSkip（最小化）", () => {
  it("最小化時の見送りが有効なら最小化中は最小化で見送られる", () => {
    const input = skipInput({
      settings: {
        skipWhenInactive: false,
        skipWhenMinimized: true,
        skipHidden: false,
      },
      activity: { appActive: true, minimized: true },
    });
    expect(evaluateSkip(input)).toBe("minimized");
  });
});

describe("evaluateSkip（非アクティブ）", () => {
  it("非アクティブ時の見送りが有効ならアプリが前面でないとき非アクティブで見送られる", () => {
    const input = skipInput({
      settings: {
        skipWhenInactive: true,
        skipWhenMinimized: false,
        skipHidden: false,
      },
      activity: { appActive: false, minimized: false },
    });
    expect(evaluateSkip(input)).toBe("inactive");
  });
});

describe("evaluateSkip（非表示カラム）", () => {
  const hiddenSettings = {
    skipWhenInactive: false,
    skipWhenMinimized: false,
    skipHidden: true,
  };

  it("非表示カラムの見送りが有効なら表示領域に無いカラムは非表示で見送られる", () => {
    const input = skipInput({
      settings: hiddenSettings,
      visibleColumnIds: new Set(["c2"]),
    });
    expect(evaluateSkip(input)).toBe("hidden");
  });

  it("表示領域にあるカラムは非表示で見送られない", () => {
    const input = skipInput({
      settings: hiddenSettings,
      visibleColumnIds: new Set(["c1"]),
    });
    expect(evaluateSkip(input)).toBeNull();
  });

  it("表示カラムの判定材料が無いときは全カラム表示中とみなす", () => {
    const input = skipInput({
      settings: hiddenSettings,
      visibleColumnIds: null,
    });
    expect(evaluateSkip(input)).toBeNull();
  });
});

describe("evaluateSkip（優先順位）", () => {
  it("理由が重なると自動停止、最小化、非アクティブ、非表示の順で1つだけ返す", () => {
    const all = {
      skipWhenInactive: true,
      skipWhenMinimized: true,
      skipHidden: true,
    };
    const base = skipInput({
      settings: all,
      activity: { appActive: false, minimized: true },
      visibleColumnIds: new Set<string>(),
      autoStops: { a1: { until: NOW + 1, reason: "denied" } },
    });
    expect(evaluateSkip(base)).toBe("autoStop");
    expect(evaluateSkip({ ...base, autoStops: {} })).toBe("minimized");
    expect(
      evaluateSkip({
        ...base,
        autoStops: {},
        activity: { appActive: false, minimized: false },
      }),
    ).toBe("inactive");
    expect(
      evaluateSkip({
        ...base,
        autoStops: {},
        activity: { appActive: true, minimized: false },
      }),
    ).toBe("hidden");
  });

  it("設定が無効なら該当する状態でも見送らない", () => {
    const input = skipInput({
      activity: { appActive: false, minimized: true },
      visibleColumnIds: new Set<string>(),
    });
    expect(evaluateSkip(input)).toBeNull();
  });
});

describe("enqueueOnce", () => {
  const entry = (columnId: string, enqueuedAt = 0): QueueEntry => ({
    columnId,
    accountId: "a1",
    enqueuedAt,
  });

  it("順番待ちに居ないカラムは末尾に追加される", () => {
    expect(enqueueOnce([entry("c1")], entry("c2"))).toEqual([
      entry("c1"),
      entry("c2"),
    ]);
  });

  it("同じカラムは順番待ちに2件入らない", () => {
    const queue = [entry("c1", 100)];
    expect(enqueueOnce(queue, entry("c1", 200))).toEqual([entry("c1", 100)]);
  });
});

describe("pruneStarts", () => {
  it("60秒の窓の外の開始時刻だけを捨てる", () => {
    const now = 100_000;
    expect(pruneStarts([39_999, 40_000, 40_001, 100_000], now)).toEqual([
      40_001, 100_000,
    ]);
  });
});

describe("pickNextDispatch", () => {
  const q = (
    columnId: string,
    accountId = "a1",
    enqueuedAt = 0,
  ): QueueEntry => ({
    columnId,
    accountId,
    enqueuedAt,
  });
  const base = {
    now: 100_000,
    lastStartAt: null as number | null,
    startsByAccount: {} as Record<string, number[]>,
    accountMaxStarts: 4,
    isEligible: () => true,
  };

  it("順番待ちの先頭を1件選び残りを順番待ちのまま返す", () => {
    const result = pickNextDispatch({ ...base, queue: [q("c1"), q("c2")] });
    expect(result.next).toEqual(q("c1"));
    expect(result.remaining).toEqual([q("c2")]);
    expect(result.dropped).toEqual([]);
  });

  it("直前の開始から5秒未満なら何も選ばず順番待ちを保つ", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1")],
      lastStartAt: 100_000 - 4_999,
    });
    expect(result.next).toBeNull();
    expect(result.remaining).toEqual([q("c1")]);
  });

  it("直前の開始からちょうど5秒なら選ぶ", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1")],
      lastStartAt: 100_000 - 5_000,
    });
    expect(result.next).toEqual(q("c1"));
  });

  it("実行できない要求は捨ててその次の要求を選ぶ", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1"), q("c2"), q("c3")],
      isEligible: (e) => e.columnId === "c3",
    });
    expect(result.dropped).toEqual([q("c1"), q("c2")]);
    expect(result.next).toEqual(q("c3"));
    expect(result.remaining).toEqual([]);
  });

  it("5秒未満で何も選ばないときは実行できない要求も捨てない", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1")],
      lastStartAt: 99_000,
      isEligible: () => false,
    });
    expect(result.dropped).toEqual([]);
    expect(result.remaining).toEqual([q("c1")]);
  });

  it("同じアカウントの直近60秒の開始が4回なら飛ばして別アカウントを先に選び先頭は順番待ちに残す", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1", "a1"), q("c2", "a2")],
      startsByAccount: { a1: [50_000, 60_000, 70_000, 80_000] },
    });
    expect(result.next).toEqual(q("c2", "a2"));
    expect(result.remaining).toEqual([q("c1", "a1")]);
    expect(result.dropped).toEqual([]);
  });

  it("回数制限の対象しか居なければ何も選ばず全て順番待ちに残す", () => {
    const result = pickNextDispatch({
      ...base,
      queue: [q("c1", "a1"), q("c2", "a1")],
      startsByAccount: { a1: [50_000, 60_000, 70_000, 80_000] },
    });
    expect(result.next).toBeNull();
    expect(result.remaining).toEqual([q("c1", "a1"), q("c2", "a1")]);
  });

  it("回数を8にすると同じアカウントの直近60秒の開始が7回までなら選び8回なら飛ばす", () => {
    const starts = (n: number) =>
      Array.from({ length: n }, (_, i) => 45_000 + i * 5_000);
    const seven = pickNextDispatch({
      ...base,
      accountMaxStarts: 8,
      queue: [q("c1", "a1")],
      startsByAccount: { a1: starts(7) },
    });
    expect(seven.next).toEqual(q("c1", "a1"));
    const eight = pickNextDispatch({
      ...base,
      accountMaxStarts: 8,
      queue: [q("c1", "a1")],
      startsByAccount: { a1: starts(8) },
    });
    expect(eight.next).toBeNull();
    expect(eight.remaining).toEqual([q("c1", "a1")]);
  });

  it("回数を1にすると同じアカウントの直近60秒の開始が1回あれば飛ばす", () => {
    const result = pickNextDispatch({
      ...base,
      accountMaxStarts: 1,
      queue: [q("c1", "a1")],
      startsByAccount: { a1: [70_000] },
    });
    expect(result.next).toBeNull();
  });

  it("窓の外の開始は回数に数えず3回までなら選ぶ", () => {
    const withOld = pickNextDispatch({
      ...base,
      queue: [q("c1", "a1")],
      startsByAccount: { a1: [10_000, 50_000, 60_000, 70_000] },
    });
    expect(withOld.next).toEqual(q("c1", "a1"));
  });
});

describe("detectAutoStop", () => {
  const now = 1_000_000_000;

  it.each([429, 403])("HTTP %i で15分間停止する", (status) => {
    expect(detectAutoStop({ status }, now)).toEqual({
      until: now + 15 * 60_000,
      reason: "denied",
    });
  });

  it("ステータス200や0では残量が十分なら停止しない", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 50, reset: now / 1000 + 600 },
        now,
      ),
    ).toBeNull();
    expect(detectAutoStop({ status: 0 }, now)).toBeNull();
  });

  it("タイムライン応答の残りが5%未満ならリセット時刻まで停止する", () => {
    const reset = now / 1000 + 600;
    expect(
      detectAutoStop({ status: 200, limit: 100, remaining: 4, reset }, now),
    ).toEqual({
      until: reset * 1000,
      reason: "rateLimit",
    });
  });

  it("残りがちょうど5%なら停止しない", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 5, reset: now / 1000 + 600 },
        now,
      ),
    ).toBeNull();
  });

  it("リセット時刻が過去なら残りが少なくても停止しない", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 0, reset: now / 1000 },
        now,
      ),
    ).toBeNull();
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 0, reset: now / 1000 - 10 },
        now,
      ),
    ).toBeNull();
  });

  it("リセット時刻が60分より先なら60分に丸める", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 0, reset: now / 1000 + 7200 },
        now,
      ),
    ).toEqual({ until: now + 60 * 60_000, reason: "rateLimit" });
  });

  it("limitが0以下なら停止しない", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: 0, remaining: 0, reset: now / 1000 + 600 },
        now,
      ),
    ).toBeNull();
  });

  it("limitやremainingやresetが欠けていれば残量では停止しない", () => {
    expect(
      detectAutoStop(
        { status: 200, limit: null, remaining: 0, reset: now / 1000 + 60 },
        now,
      ),
    ).toBeNull();
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: null, reset: now / 1000 + 60 },
        now,
      ),
    ).toBeNull();
    expect(
      detectAutoStop(
        { status: 200, limit: 100, remaining: 0, reset: null },
        now,
      ),
    ).toBeNull();
  });

  it("拒否と残量の両方に該当するときは再開予定時刻が遅い方を採る", () => {
    const later = detectAutoStop(
      { status: 429, limit: 100, remaining: 0, reset: now / 1000 + 1800 },
      now,
    );
    expect(later).toEqual({ until: now + 30 * 60_000, reason: "rateLimit" });
    const earlier = detectAutoStop(
      { status: 429, limit: 100, remaining: 0, reset: now / 1000 + 60 },
      now,
    );
    expect(earlier).toEqual({ until: now + 15 * 60_000, reason: "denied" });
  });
});

describe("mergeAutoStop", () => {
  const now = 1_000_000_000;

  it("停止中でなければ新しい停止をそのまま採る", () => {
    const incoming = { until: now + 1000, reason: "denied" } as const;
    expect(mergeAutoStop(undefined, incoming)).toEqual(incoming);
  });

  it("停止中の再検知では再開予定時刻が遅い方になる", () => {
    const current = { until: now + 5 * 60_000, reason: "rateLimit" } as const;
    const incoming = { until: now + 15 * 60_000, reason: "denied" } as const;
    expect(mergeAutoStop(current, incoming)).toEqual(incoming);
  });

  it("早い再開予定の検知では再開予定時刻が早まらない", () => {
    const current = { until: now + 15 * 60_000, reason: "denied" } as const;
    const incoming = { until: now + 3 * 60_000, reason: "rateLimit" } as const;
    expect(mergeAutoStop(current, incoming)).toEqual(current);
  });

  it("同時刻なら新しい方の理由を採る", () => {
    const current = { until: now + 1000, reason: "rateLimit" } as const;
    const incoming = { until: now + 1000, reason: "denied" } as const;
    expect(mergeAutoStop(current, incoming)).toEqual(incoming);
  });
});

describe("shouldShowIntervalNotice", () => {
  it.each([
    { total: 3, same: 1, interval: 60, expected: false },
    { total: 12, same: 1, interval: 60, expected: false },
    { total: 13, same: 1, interval: 60, expected: true },
    { total: 5, same: 5, interval: 60, expected: true },
    { total: 4, same: 4, interval: 60, expected: false },
    { total: 5, same: 5, interval: 300, expected: false },
  ])(
    "実際の間隔が延びうるかの判定は例の表どおりになる（総数$total 同アカウント$same 周期$interval 秒）",
    ({ total, same, interval, expected }) => {
      expect(
        shouldShowIntervalNotice({
          timing: "jitter",
          intervalSec: interval,
          targetCount: total,
          sameAccountCount: same,
          accountMaxStarts: 4,
        }),
      ).toBe(expected);
    },
  );

  it.each([0, -1])("周期が%iのときは注意を出さない", (intervalSec) => {
    expect(
      shouldShowIntervalNotice({
        timing: "jitter",
        intervalSec,
        targetCount: 10,
        sameAccountCount: 10,
        accountMaxStarts: 4,
      }),
    ).toBe(false);
  });

  it("厳密では同じアカウント10個でも注意を出さない", () => {
    expect(
      shouldShowIntervalNotice({
        timing: "strict",
        intervalSec: 60,
        targetCount: 10,
        sameAccountCount: 10,
        accountMaxStarts: 4,
      }),
    ).toBe(false);
  });

  it("間隔の注意は設定した回数で出るかどうかが決まる", () => {
    const args = {
      timing: "jitter",
      intervalSec: 60,
      targetCount: 5,
      sameAccountCount: 5,
    } as const;
    expect(shouldShowIntervalNotice({ ...args, accountMaxStarts: 4 })).toBe(
      true,
    );
    expect(shouldShowIntervalNotice({ ...args, accountMaxStarts: 5 })).toBe(
      false,
    );
  });
});

describe("normalizeAutoReloadAccountMaxStarts", () => {
  it.each([
    { stored: 0, expected: 1 },
    { stored: 13, expected: 12 },
    { stored: -2, expected: 1 },
    { stored: 3.4, expected: 3 },
    { stored: 3.6, expected: 4 },
    { stored: 12.6, expected: 12 },
    { stored: "文字列", expected: 4 },
    { stored: null, expected: 4 },
    { stored: undefined, expected: 4 },
    { stored: true, expected: 4 },
    { stored: [8], expected: 4 },
    { stored: Number.NaN, expected: 4 },
    { stored: Number.POSITIVE_INFINITY, expected: 4 },
    { stored: 1, expected: 1 },
    { stored: 12, expected: 12 },
  ])(
    "範囲外や不正な回数は補正される（保存値 $stored は $expected として扱われる）",
    ({ stored, expected }) => {
      expect(normalizeAutoReloadAccountMaxStarts(stored)).toBe(expected);
    },
  );
});

describe("countTargetColumns", () => {
  const col = (
    accountId: string,
    pageType: PageType,
    autoReloadEnabled: boolean,
    autoReloadInterval = 60,
  ) =>
    ({
      accountId,
      pageType,
      settings: { autoReloadEnabled, autoReloadInterval },
    }) as Pick<Column, "accountId" | "pageType" | "settings">;

  it("自動更新の対象カラムだけを数える", () => {
    const columns = [
      col("a1", "home", true),
      col("a1", "compose", true),
      col("a1", "external", true),
      col("a1", "list", true),
      col("a2", "home", false),
      col("a2", "search", true),
    ];
    expect(countTargetColumns(columns)).toBe(2);
  });

  it("アカウントを渡すとそのアカウントの対象カラムだけを数える", () => {
    const columns = [
      col("a1", "home", true),
      col("a1", "search", true),
      col("a1", "list", true),
      col("a2", "home", true),
    ];
    expect(countTargetColumns(columns, "a1")).toBe(2);
  });
});

describe("maxTargetColumnsPerAccount", () => {
  it("アカウントごとの対象カラム数の最大値を返す", () => {
    const col = (accountId: string, enabled = true) =>
      ({
        accountId,
        pageType: "home",
        settings: { autoReloadEnabled: enabled, autoReloadInterval: 60 },
      }) as Pick<Column, "accountId" | "pageType" | "settings">;
    const columns = [
      col("a1"),
      col("a2"),
      col("a2"),
      col("a2"),
      col("a3"),
      col("a3"),
      col("a1", false),
      col("a1", false),
      col("a1", false),
      col("a1", false),
    ];
    expect(maxTargetColumnsPerAccount(columns)).toBe(3);
  });

  it("対象カラムが無ければ0を返す", () => {
    expect(maxTargetColumnsPerAccount([])).toBe(0);
  });
});
