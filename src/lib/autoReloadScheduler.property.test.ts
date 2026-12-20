// autoReloadScheduler.ts の純粋関数に対する fast-check プロパティテスト。
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX,
  AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN,
  AUTO_RELOAD_ACCOUNT_WINDOW_MS,
  AUTO_RELOAD_MIN_START_GAP_MS,
  decideWaitMs,
  enqueueOnce,
  mergeAutoStop,
  normalizeAutoReloadAccountMaxStarts,
  pickNextDispatch,
  pruneStarts,
  shouldShowIntervalNotice,
  type AutoStop,
  type QueueEntry,
} from "./autoReloadScheduler";

const unitRandom = fc.double({
  min: 0,
  max: 1,
  noNaN: true,
  maxExcluded: true,
});

describe("decideWaitMs プロパティ", () => {
  it("揺らぎありの待ち時間は周期の80%以上120%以下になる", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 3600 }),
        unitRandom,
        (interval, r) => {
          const wait = decideWaitMs(interval, "jitter", () => r);
          // 浮動小数の誤差を避けるため 5 倍した整数で 80%〜120% を比べる
          expect(wait * 5).toBeGreaterThanOrEqual(4 * interval * 1000);
          expect(wait * 5).toBeLessThanOrEqual(6 * interval * 1000);
        },
      ),
    );
  });

  it("厳密の待ち時間は乱数に関係なく常に周期ちょうどになる", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 3600 }),
        unitRandom,
        (interval, r) => {
          expect(decideWaitMs(interval, "strict", () => r)).toBe(
            interval * 1000,
          );
        },
      ),
    );
  });
});

const accountMaxStartsArb = fc.integer({
  min: AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN,
  max: AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX,
});

describe("順番待ちの不変条件プロパティ", () => {
  const scenario = fc.record({
    accounts: fc.array(fc.integer({ min: 0, max: 3 }), {
      minLength: 1,
      maxLength: 12,
    }),
    // 各 tick の経過時間(ms)と、その tick で時刻が来て順番待ちへ入れるカラム番号の列
    ticks: fc.array(
      fc.record({
        elapsed: fc.integer({ min: 0, max: 3000 }),
        due: fc.array(fc.nat({ max: 11 }), { maxLength: 4 }),
      }),
      { minLength: 1, maxLength: 200 },
    ),
  });

  it("開始間隔は常に5秒以上でアカウントごとの60秒窓は設定した回数以下で順番待ちに同一カラムは2件入らない", () => {
    fc.assert(
      fc.property(
        scenario,
        accountMaxStartsArb,
        ({ accounts, ticks }, accountMaxStarts) => {
          let queue: QueueEntry[] = [];
          let now = 1_000_000;
          let lastStartAt: number | null = null;
          const startsByAccount: Record<string, number[]> = {};
          const allStarts: number[] = [];
          const log: { accountId: string; at: number }[] = [];

          for (const tick of ticks) {
            now += tick.elapsed;
            for (const index of tick.due) {
              const columnId = `c${index % accounts.length}`;
              const accountId = `a${accounts[index % accounts.length]}`;
              queue = enqueueOnce(queue, {
                columnId,
                accountId,
                enqueuedAt: now,
              });
            }
            const ids = queue.map((e) => e.columnId);
            expect(new Set(ids).size).toBe(ids.length);

            const result = pickNextDispatch({
              queue,
              now,
              lastStartAt,
              startsByAccount,
              accountMaxStarts,
              isEligible: () => true,
            });
            queue = result.remaining;
            if (result.next !== null) {
              const { accountId } = result.next;
              lastStartAt = now;
              allStarts.push(now);
              log.push({ accountId, at: now });
              startsByAccount[accountId] = [
                ...pruneStarts(startsByAccount[accountId] ?? [], now),
                now,
              ];
            }
          }

          for (let i = 1; i < allStarts.length; i += 1) {
            expect(allStarts[i] - allStarts[i - 1]).toBeGreaterThanOrEqual(
              AUTO_RELOAD_MIN_START_GAP_MS,
            );
          }
          for (const { accountId, at } of log) {
            const inWindow = log.filter(
              (l) =>
                l.accountId === accountId &&
                l.at <= at &&
                at - l.at < AUTO_RELOAD_ACCOUNT_WINDOW_MS,
            );
            expect(inWindow.length).toBeLessThanOrEqual(accountMaxStarts);
          }
        },
      ),
    );
  });
});

describe("normalizeAutoReloadAccountMaxStarts プロパティ", () => {
  it("どんな値でも結果は範囲内の整数で、範囲内の整数はそのまま返り、再適用しても変わらない", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const result = normalizeAutoReloadAccountMaxStarts(value);
        expect(Number.isInteger(result)).toBe(true);
        expect(result).toBeGreaterThanOrEqual(
          AUTO_RELOAD_ACCOUNT_MAX_STARTS_MIN,
        );
        expect(result).toBeLessThanOrEqual(AUTO_RELOAD_ACCOUNT_MAX_STARTS_MAX);
        expect(normalizeAutoReloadAccountMaxStarts(result)).toBe(result);
      }),
    );
    fc.assert(
      fc.property(accountMaxStartsArb, (n) => {
        expect(normalizeAutoReloadAccountMaxStarts(n)).toBe(n);
      }),
    );
  });
});

describe("mergeAutoStop プロパティ", () => {
  const autoStop: fc.Arbitrary<AutoStop> = fc.record({
    until: fc.integer({ min: 0, max: 1_000_000 }),
    reason: fc.constantFrom("rateLimit", "denied"),
  });

  it("結果の再開予定時刻は両者の最大値になる", () => {
    fc.assert(
      fc.property(autoStop, autoStop, (a, b) => {
        expect(mergeAutoStop(a, b).until).toBe(Math.max(a.until, b.until));
      }),
    );
  });

  it("再開予定時刻は順序を入れ替えても同じで同じ値の再適用で変わらず単調に遅くなる", () => {
    fc.assert(
      fc.property(autoStop, autoStop, (a, b) => {
        const ab = mergeAutoStop(a, b);
        expect(mergeAutoStop(b, a).until).toBe(ab.until);
        expect(mergeAutoStop(ab, b).until).toBe(ab.until);
        expect(mergeAutoStop(ab, a).until).toBe(ab.until);
        expect(ab.until).toBeGreaterThanOrEqual(a.until);
      }),
    );
  });
});

describe("shouldShowIntervalNotice プロパティ", () => {
  it("回数を増やすと注意は出ている状態から出ない状態にしか変わらない", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 400 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        accountMaxStartsArb,
        accountMaxStartsArb,
        (intervalSec, targetCount, sameAccountCount, a, b) => {
          const [fewer, more] = a <= b ? [a, b] : [b, a];
          const base = {
            timing: "jitter" as const,
            intervalSec,
            targetCount,
            sameAccountCount,
          };
          const withFewer = shouldShowIntervalNotice({
            ...base,
            accountMaxStarts: fewer,
          });
          const withMore = shouldShowIntervalNotice({
            ...base,
            accountMaxStarts: more,
          });
          expect(!withFewer && withMore).toBe(false);
        },
      ),
    );
  });

  it("周期を延ばすと注意は出ている状態から出ない状態にしか変わらない", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 400 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        (interval, extra, targetCount, sameAccountCount) => {
          const base = {
            timing: "jitter" as const,
            targetCount,
            sameAccountCount,
            accountMaxStarts: 4,
          };
          const shorter = shouldShowIntervalNotice({
            ...base,
            intervalSec: interval,
          });
          const longer = shouldShowIntervalNotice({
            ...base,
            intervalSec: interval + extra,
          });
          expect(!shorter && longer).toBe(false);
        },
      ),
    );
  });
});
