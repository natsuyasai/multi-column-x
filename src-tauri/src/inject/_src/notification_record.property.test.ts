// notification_record.ts の mergeNotificationIds に対する fast-check プロパティテスト。
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergeNotificationIds } from "./notification_record";

const MAX_RECORDED_IDS = 200;

// ID の種類を絞って重複を起こし、長さは上限を超えるところまで生成する。
const idsArb = fc.array(
  fc.nat(400).map((n) => `notification-${n}`),
  { maxLength: 300, size: "max" },
);

describe("mergeNotificationIds プロパティ", () => {
  it("重複が無く、200件以下になる", () => {
    fc.assert(
      fc.property(idsArb, idsArb, (current, previous) => {
        const merged = mergeNotificationIds(current, previous);

        expect(new Set(merged).size).toBe(merged.length);
        expect(merged.length).toBeLessThanOrEqual(MAX_RECORDED_IDS);
      }),
    );
  });

  it("今見えている ID が、重複を除いた順のまま先頭に並ぶ", () => {
    fc.assert(
      fc.property(idsArb, idsArb, (current, previous) => {
        const head = [...new Set(current)].slice(0, MAX_RECORDED_IDS);

        const merged = mergeNotificationIds(current, previous);

        expect(merged.slice(0, head.length)).toEqual(head);
      }),
    );
  });

  it("どの要素も入力のどちらかに含まれる", () => {
    fc.assert(
      fc.property(idsArb, idsArb, (current, previous) => {
        const inputs = new Set([...current, ...previous]);

        const merged = mergeNotificationIds(current, previous);

        expect(merged.filter((id) => !inputs.has(id))).toEqual([]);
      }),
    );
  });
});
