import { describe, expect, it } from "vitest";
import {
  isUpdateSnoozed,
  shouldAutoPrompt,
  snoozeUntil,
  UPDATE_SNOOZE_DAYS,
} from "./updatePrompt";

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const none = { skippedVersion: null, snoozeUntilRecord: null };

describe("snoozeUntil", () => {
  it("押した時刻の72時間後を返す", () => {
    expect(UPDATE_SNOOZE_DAYS).toBe(3);
    expect(snoozeUntil(NOW)).toBe(NOW + 72 * HOUR);
  });
});

describe("isUpdateSnoozed", () => {
  it("記録が無ければ期間外", () => {
    expect(isUpdateSnoozed(null, NOW)).toBe(false);
  });
  it("終了の1ミリ秒前は期間中", () => {
    expect(isUpdateSnoozed(String(NOW + 1), NOW)).toBe(true);
  });
  it("終了時刻ちょうどは期間外", () => {
    expect(isUpdateSnoozed(String(NOW), NOW)).toBe(false);
  });
  it("終了時刻を過ぎていれば期間外", () => {
    expect(isUpdateSnoozed(String(NOW - 1), NOW)).toBe(false);
  });
  it("現在から72時間ちょうど先の記録は期間中", () => {
    expect(isUpdateSnoozed(String(NOW + 72 * HOUR), NOW)).toBe(true);
  });
  it("現在から72時間より1ミリ秒先の記録は期間外", () => {
    expect(isUpdateSnoozed(String(NOW + 72 * HOUR + 1), NOW)).toBe(false);
  });
  it("空文字は期間外", () => {
    expect(isUpdateSnoozed("", NOW)).toBe(false);
  });
  it("日時として読めない文字列は期間外", () => {
    expect(isUpdateSnoozed("あした", NOW)).toBe(false);
  });
});

describe("shouldAutoPrompt", () => {
  it("記録が何も無ければ表示する", () => {
    expect(shouldAutoPrompt("1.2.0", none, NOW)).toBe(true);
  });
  it("スキップしたバージョンと同じなら表示しない", () => {
    expect(
      shouldAutoPrompt("1.2.0", { ...none, skippedVersion: "1.2.0" }, NOW),
    ).toBe(false);
  });
  it("スキップしたバージョンと異なれば表示する", () => {
    expect(
      shouldAutoPrompt("1.3.0", { ...none, skippedVersion: "1.2.0" }, NOW),
    ).toBe(true);
  });
  it("期間中はスキップ済みでない別のバージョンでも表示しない", () => {
    const records = {
      skippedVersion: null,
      snoozeUntilRecord: String(NOW + HOUR),
    };
    expect(shouldAutoPrompt("1.2.0", records, NOW)).toBe(false);
    expect(shouldAutoPrompt("1.3.0", records, NOW)).toBe(false);
  });
  it("期間が過ぎても、スキップしたバージョンは表示しない", () => {
    const records = {
      skippedVersion: "1.2.0",
      snoozeUntilRecord: String(NOW - HOUR),
    };
    expect(shouldAutoPrompt("1.2.0", records, NOW)).toBe(false);
  });
  it("期間が過ぎれば、スキップしていないバージョンは表示する", () => {
    const records = {
      skippedVersion: "1.2.0",
      snoozeUntilRecord: String(NOW - HOUR),
    };
    expect(shouldAutoPrompt("1.3.0", records, NOW)).toBe(true);
  });
});
