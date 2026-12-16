import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isUpdateSnoozed, shouldAutoPrompt, snoozeUntil } from "./updatePrompt";

const HOUR = 60 * 60 * 1000;
const PERIOD = 72 * HOUR;
const time = fc.integer({ min: 0, max: 4_000_000_000_000 });

describe("しばらく表示しない期間のプロパティ", () => {
  it("押した時刻から72時間未満の任意の時刻では期間中になる", () => {
    fc.assert(
      fc.property(
        time,
        fc.integer({ min: 0, max: PERIOD - 1 }),
        (pressed, d) => {
          const record = String(snoozeUntil(pressed));
          expect(isUpdateSnoozed(record, pressed + d)).toBe(true);
        },
      ),
    );
  });

  it("押した時刻から72時間以上経った任意の時刻では期間外になる", () => {
    fc.assert(
      fc.property(
        time,
        fc.integer({ min: 0, max: 10 * PERIOD }),
        (pressed, d) => {
          const record = String(snoozeUntil(pressed));
          expect(isUpdateSnoozed(record, pressed + PERIOD + d)).toBe(false);
        },
      ),
    );
  });

  it("期間中はどのバージョンも表示しない", () => {
    fc.assert(
      fc.property(
        time,
        fc.integer({ min: 0, max: PERIOD - 1 }),
        fc.string(),
        fc.option(fc.string(), { nil: null }),
        (pressed, d, version, skippedVersion) => {
          const records = {
            skippedVersion,
            snoozeUntilRecord: String(snoozeUntil(pressed)),
          };
          expect(shouldAutoPrompt(version, records, pressed + d)).toBe(false);
        },
      ),
    );
  });
});
