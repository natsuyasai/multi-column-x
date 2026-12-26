import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  addLane,
  appendToLane,
  applyLayoutToColumns,
  createLayoutState,
  type LayoutState,
  moveFilledLane,
  moveLane,
  positionOf,
  removeLane,
  setCardHeight,
  swapCards,
  unassignCard,
} from "@/components/AppSettingsPanel/columnLayoutState";
import type { Column } from "@/types";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";

const columnsArb: fc.Arbitrary<Column[]> = fc
  .array(
    fc.record({
      gridCol: fc.integer({ min: 0, max: 4 }),
      gridRow: fc.integer({ min: 0, max: 4 }),
      order: fc.integer({ min: 0, max: 10 }),
    }),
    { maxLength: 8 },
  )
  .map((items) =>
    items.map((item, i) => ({
      id: `c${i}`,
      accountId: "acc-1",
      pageType: "home" as const,
      width: 350,
      heightMode: "auto" as const,
      settings: DEFAULT_COLUMN_SETTINGS,
      ...item,
    })),
  );

type Operation = (state: LayoutState) => LayoutState;

/** 範囲外の index や存在しない id も混ぜる */
const indexArb = fc.integer({ min: -1, max: 6 });
const idArb = fc.integer({ min: 0, max: 8 }).map((i) => `c${i}`);

const operationArb: fc.Arbitrary<Operation> = fc.oneof(
  fc.tuple(indexArb, indexArb).map(
    ([a, b]): Operation =>
      (s) =>
        moveLane(s, a, b),
  ),
  fc.tuple(indexArb, indexArb).map(
    ([a, b]): Operation =>
      (s) =>
        moveFilledLane(s, a, b),
  ),
  fc.constant<Operation>(addLane),
  indexArb.map(
    (i): Operation =>
      (s) =>
        removeLane(s, i),
  ),
  fc.tuple(idArb, indexArb).map(
    ([id, i]): Operation =>
      (s) =>
        appendToLane(s, id, i),
  ),
  fc.tuple(idArb, idArb).map(
    ([a, b]): Operation =>
      (s) =>
        swapCards(s, a, b),
  ),
  idArb.map(
    (id): Operation =>
      (s) =>
        unassignCard(s, id),
  ),
  fc.tuple(idArb, fc.integer({ min: 1, max: 100 })).map(
    ([id, heightValue]): Operation =>
      (s) =>
        setCardHeight(s, id, {
          heightMode: "fixed",
          heightValue,
          heightUnit: "%",
        }),
  ),
);

const operationsArb = fc.array(operationArb, { maxLength: 20 });

function run(columns: Column[], operations: Operation[]): LayoutState {
  return operations.reduce(
    (state, operation) => operation(state),
    createLayoutState(columns),
  );
}

/** 位置・高さ・order 以外の項目 */
function otherProps(column: Column) {
  const {
    gridCol: _col,
    gridRow: _row,
    order: _order,
    heightMode: _mode,
    heightValue: _value,
    heightUnit: _unit,
    ...rest
  } = column;
  return rest;
}

describe("カラム配置の下書き プロパティ", () => {
  it("どんな操作の後も全カードは列か未割当にちょうど1回現れ、列は1つ以上ある", () => {
    fc.assert(
      fc.property(columnsArb, operationsArb, (columns, operations) => {
        const state = run(columns, operations);
        const placed = [
          ...state.lanes.flatMap((l) => l.cardIds),
          ...state.unassigned,
        ];
        expect(placed.sort()).toEqual(columns.map((c) => c.id).sort());
        expect(state.lanes.length).toBeGreaterThanOrEqual(1);
        expect(new Set(state.lanes.map((l) => l.key)).size).toBe(
          state.lanes.length,
        );
      }),
    );
  });

  it("反映しても位置・高さ・order以外は変わらない", () => {
    fc.assert(
      fc.property(columnsArb, operationsArb, (columns, operations) => {
        const applied = applyLayoutToColumns(run(columns, operations), columns);
        expect(applied.map(otherProps)).toEqual(columns.map(otherProps));
      }),
    );
  });

  it("反映後のカラムから作り直すと同じ位置になる（未割当と右端の空き列が無い場合）", () => {
    fc.assert(
      fc.property(columnsArb, operationsArb, (columns, operations) => {
        const state = run(columns, operations);
        fc.pre(state.unassigned.length === 0);
        fc.pre(state.lanes[state.lanes.length - 1].cardIds.length > 0);
        const recreated = createLayoutState(
          applyLayoutToColumns(state, columns),
        );
        for (const { id } of columns) {
          expect(positionOf(recreated, id)).toEqual(positionOf(state, id));
        }
      }),
    );
  });
});
