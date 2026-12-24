// auto_reload.ts の compareStatusIds / maxStatusId と通知の新着判定に対する fast-check プロパティテスト。
// status ID は 1〜19 桁の正の数値文字列として生成する。BigInt は期待値の算出にのみ使う。
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import "./x_dom";
import {
  compareStatusIds,
  createNotificationNewnessTracker,
  maxStatusId,
} from "./auto_reload";
import type { NotificationRecord } from "./notification_record";
import {
  buildCell,
  buildNotificationLink,
  buildTimelineSection,
} from "./x_dom_test_dom";

const MAX_19_DIGITS = 10n ** 19n - 1n;

const statusIdArb = fc
  .bigInt({ min: 1n, max: MAX_19_DIGITS })
  .map((n) => n.toString());

/** ちょうど digits 桁の正の数値文字列。 */
function idWithDigits(digits: number): fc.Arbitrary<string> {
  return fc
    .bigInt({
      min: 10n ** BigInt(digits - 1),
      max: 10n ** BigInt(digits) - 1n,
    })
    .map((n) => n.toString());
}

// 桁数が確実に異なる 2 つの ID（先頭要素のほうが桁数が少ない）。
const shorterLongerArb = fc
  .tuple(fc.integer({ min: 1, max: 19 }), fc.integer({ min: 1, max: 19 }))
  .filter(([shortLen, longLen]) => shortLen < longLen)
  .chain(([shortLen, longLen]) =>
    fc.tuple(idWithDigits(shortLen), idWithDigits(longLen)),
  );

const nullableIdArb = fc.option(statusIdArb, { nil: null });

describe("compareStatusIds プロパティ", () => {
  it("反射性: 同じ値どうしの比較は0になる", () => {
    fc.assert(
      fc.property(statusIdArb, (a) => {
        expect(compareStatusIds(a, a)).toBe(0);
      }),
    );
  });

  it("反対称性: 引数を入れ替えると符号が反転する", () => {
    fc.assert(
      fc.property(statusIdArb, statusIdArb, (a, b) => {
        expect(Math.sign(compareStatusIds(a, b))).toBe(
          -Math.sign(compareStatusIds(b, a)) + 0,
        );
      }),
    );
  });

  it("推移性: a<=b かつ b<=c ならば a<=c", () => {
    fc.assert(
      fc.property(statusIdArb, statusIdArb, statusIdArb, (a, b, c) => {
        fc.pre(compareStatusIds(a, b) <= 0 && compareStatusIds(b, c) <= 0);
        expect(compareStatusIds(a, c)).toBeLessThanOrEqual(0);
      }),
    );
  });

  it("BigIntによる数値比較と一致する", () => {
    fc.assert(
      fc.property(statusIdArb, statusIdArb, (a, b) => {
        const x = BigInt(a);
        const y = BigInt(b);
        let expected = 0;
        if (x > y) expected = 1;
        else if (x < y) expected = -1;
        expect(compareStatusIds(a, b)).toBe(expected);
      }),
    );
  });

  it("桁数が多いほうが常に大きい", () => {
    fc.assert(
      fc.property(shorterLongerArb, ([shorter, longer]) => {
        expect(compareStatusIds(shorter, longer)).toBe(-1);
        expect(compareStatusIds(longer, shorter)).toBe(1);
      }),
    );
  });
});

describe("maxStatusId プロパティ", () => {
  it("可換性: 引数の順序に依存しない", () => {
    fc.assert(
      fc.property(nullableIdArb, nullableIdArb, (a, b) => {
        expect(maxStatusId(a, b)).toBe(maxStatusId(b, a));
      }),
    );
  });

  it("冪等性: 同じ値どうしの最大はその値自身", () => {
    fc.assert(
      fc.property(nullableIdArb, (a) => {
        expect(maxStatusId(a, a)).toBe(a);
      }),
    );
  });

  it("結合性: 畳み込みの順序に依存しない", () => {
    fc.assert(
      fc.property(nullableIdArb, nullableIdArb, nullableIdArb, (a, b, c) => {
        expect(maxStatusId(maxStatusId(a, b), c)).toBe(
          maxStatusId(a, maxStatusId(b, c)),
        );
      }),
    );
  });

  it("nullは単位元として振る舞う", () => {
    fc.assert(
      fc.property(nullableIdArb, (a) => {
        expect(maxStatusId(a, null)).toBe(a);
        expect(maxStatusId(null, a)).toBe(a);
      }),
    );
  });

  it("結果はBigIntで比べた最大値と一致する", () => {
    fc.assert(
      fc.property(statusIdArb, statusIdArb, (a, b) => {
        const expected = BigInt(a) > BigInt(b) ? a : b;
        expect(maxStatusId(a, b)).toBe(expected);
      }),
    );
  });
});

/**
 * count 件の組み立てが進む順とまとまり。同じ回に組み立てが完了するセルの index を、完了する順に並べる。
 */
function assemblyStepsArb(count: number): fc.Arbitrary<number[][]> {
  return fc
    .array(fc.nat(count - 1), { minLength: count, maxLength: count })
    .map((stepOfCell) =>
      [...new Set(stepOfCell)]
        .sort((a, b) => a - b)
        .map((step) =>
          stepOfCell.flatMap((s, index) => (s === step ? [index] : [])),
        ),
    );
}

/** いいね通知の一覧を表示してから組み立てを進め、各回の取り込みの結果を返す。 */
function absorbWhileAssembling(
  ids: string[],
  steps: number[][],
  record: NotificationRecord | null,
): boolean[] {
  const section = buildTimelineSection([]);
  const cells = ids.map((id, index) =>
    buildCell(index, buildNotificationLink(id)),
  );
  cells.forEach((cell, i) => setLabel(cell, `${ids[i]}さんがいいねしました`));
  section.querySelector("ul")!.append(...cells);
  const tracker = createNotificationNewnessTracker({
    load: () => record,
    save: () => {},
  });

  const results = [tracker.absorb(section)];
  for (const indexes of steps) {
    for (const i of indexes) assemble(cells[i], ids[i]);
    results.push(tracker.absorb(section));
  }
  return results;
}

/** 組み立ての完了。fiber が付くのと同時に通知の文言も変わる。 */
function assemble(cell: HTMLElement, id: string): void {
  (cell.firstElementChild as unknown as Record<string, unknown>)[
    "__reactFiber$test"
  ] = { memoizedProps: { value: `notification-${id}` }, return: null };
  setLabel(cell, `${id}さんがあなたのポストをいいねしました`);
}

function setLabel(cell: HTMLElement, label: string): void {
  cell.querySelector("span[id]")!.textContent = label;
}

function recordOf(ids: string[]): NotificationRecord {
  return { ids: ids.map((id) => `notification-${id}`), maxTimeMs: null };
}

/** prefix で区別できる通知の ID を count 件。 */
function notificationIds(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${i}`);
}

const sameListArb = fc.integer({ min: 1, max: 8 }).chain((count) =>
  fc.record({
    ids: fc.constant(notificationIds("A", count)),
    steps: assemblyStepsArb(count),
  }),
);

// 前回の記録にある通知（old）の上に、記録に無い通知（added）が増えた一覧。
const grownListArb = fc
  .record({
    added: fc.integer({ min: 1, max: 4 }),
    old: fc.integer({ min: 1, max: 6 }),
  })
  .chain(({ added, old }) =>
    fc.record({
      addedIds: fc.constant(notificationIds("N", added)),
      oldIds: fc.constant(notificationIds("A", old)),
      steps: assemblyStepsArb(added + old),
    }),
  );

describe("通知の新着判定 プロパティ", () => {
  it("記録が無いとき、組み立てがどんな順・まとまりで進んでも新着にしない", () => {
    fc.assert(
      fc.property(sameListArb, ({ ids, steps }) => {
        const results = absorbWhileAssembling(ids, steps, null);

        expect(results).not.toContain(true);
      }),
    );
  });

  it("前回の記録と同じ一覧なら、どんな順で組み立てても新着にしない", () => {
    fc.assert(
      fc.property(sameListArb, ({ ids, steps }) => {
        const results = absorbWhileAssembling(ids, steps, recordOf(ids));

        expect(results).not.toContain(true);
      }),
    );
  });

  it("記録に無い通知が先頭に増えていれば、どんな順で組み立てても新着はちょうど1回", () => {
    fc.assert(
      fc.property(grownListArb, ({ addedIds, oldIds, steps }) => {
        const results = absorbWhileAssembling(
          [...addedIds, ...oldIds],
          steps,
          recordOf(oldIds),
        );

        expect(results.filter(Boolean)).toHaveLength(1);
      }),
    );
  });
});
