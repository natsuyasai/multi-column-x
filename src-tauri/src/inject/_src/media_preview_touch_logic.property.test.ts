// 任意の入力の並びで、長押しの状態機械が守る性質を検証する。
import fc from "fast-check";
import { describe, it, expect } from "vitest";
import {
  MCX_PREVIEW_INITIAL_TOUCH_STATE,
  MCX_PREVIEW_TOUCH_MOVE_PX,
  mcxPreviewTouchReduce,
  type McxPreviewTouchInput,
  type McxPreviewTouchState,
} from "./media_preview_touch_logic";

const PRESS_X = 100;
const PRESS_Y = 200;

/** 接触中（すべての指が離れるまで）に起きる入力。指の本数は 1 本以上。 */
const duringContact: fc.Arbitrary<McxPreviewTouchInput> = fc.oneof(
  fc.record({
    type: fc.constant("start" as const),
    touches: fc.integer({ min: 2, max: 3 }),
    x: fc.integer({ min: 0, max: 400 }),
    y: fc.integer({ min: 0, max: 400 }),
    now: fc.integer({ min: 10_000, max: 20_000 }),
    onTarget: fc.boolean(),
  }),
  fc.record({
    type: fc.constant("move" as const),
    touches: fc.integer({ min: 1, max: 3 }),
    x: fc.integer({ min: PRESS_X - 20, max: PRESS_X + 20 }),
    y: fc.integer({ min: PRESS_Y - 20, max: PRESS_Y + 20 }),
  }),
  fc.record({
    type: fc.constant("release" as const),
    touches: fc.integer({ min: 1, max: 2 }),
  }),
  fc.record({
    type: fc.constant("scroll" as const),
    now: fc.integer({ min: 10_000, max: 20_000 }),
  }),
  fc.record({ type: fc.constant("longPress" as const) }),
);

const firstTouch: fc.Arbitrary<McxPreviewTouchInput> = fc.record({
  type: fc.constant("start" as const),
  touches: fc.constant(1),
  x: fc.constant(PRESS_X),
  y: fc.constant(PRESS_Y),
  now: fc.integer({ min: 0, max: 10_000 }),
  onTarget: fc.boolean(),
});

const contact = fc.record({
  start: firstTouch,
  inputs: fc.array(duringContact, { maxLength: 20 }),
});

const scrollBefore = fc.option(fc.integer({ min: 0, max: 10_000 }), {
  nil: null,
});

function initialState(scrolledAt: number | null): McxPreviewTouchState {
  return scrolledAt === null
    ? MCX_PREVIEW_INITIAL_TOUCH_STATE
    : mcxPreviewTouchReduce(MCX_PREVIEW_INITIAL_TOUCH_STATE, {
        type: "scroll",
        now: scrolledAt,
      }).state;
}

function cancels(input: McxPreviewTouchInput): boolean {
  switch (input.type) {
    case "start":
      return input.touches >= 2;
    case "move":
      return (
        input.touches >= 2 ||
        Math.hypot(input.x - PRESS_X, input.y - PRESS_Y) >
          MCX_PREVIEW_TOUCH_MOVE_PX
      );
    case "scroll":
      return true;
    default:
      return false;
  }
}

describe("長押しの状態機械の性質", () => {
  it("1回の接触で出すのは高々1回である", () => {
    fc.assert(
      fc.property(
        scrollBefore,
        fc.array(contact, { minLength: 1, maxLength: 4 }),
        (scrolledAt, contacts) => {
          let state = initialState(scrolledAt);
          for (const { start, inputs } of contacts) {
            let opened = 0;
            for (const input of [start, ...inputs]) {
              const result = mcxPreviewTouchReduce(state, input);
              state = result.state;
              if (result.open) opened++;
            }
            state = mcxPreviewTouchReduce(state, {
              type: "release",
              touches: 0,
            }).state;
            expect(opened).toBeLessThanOrEqual(1);
          }
        },
      ),
    );
  });

  it("接触中に2本目の指・10pxを超える移動・スクロールがあれば、その後の長押しは出ない", () => {
    fc.assert(
      fc.property(scrollBefore, contact, (scrolledAt, { start, inputs }) => {
        let state = mcxPreviewTouchReduce(
          initialState(scrolledAt),
          start,
        ).state;
        let cancelled = false;
        for (const input of inputs) {
          const result = mcxPreviewTouchReduce(state, input);
          state = result.state;
          if (cancelled) expect(result.open).toBe(false);
          cancelled ||= cancels(input);
        }
        if (cancelled) {
          expect(mcxPreviewTouchReduce(state, { type: "longPress" }).open).toBe(
            false,
          );
        }
      }),
    );
  });

  it("指が離れた後は何も抑えない", () => {
    fc.assert(
      fc.property(contact, ({ start, inputs }) => {
        let state = MCX_PREVIEW_INITIAL_TOUCH_STATE;
        for (const input of [start, ...inputs]) {
          state = mcxPreviewTouchReduce(state, input).state;
        }
        const result = mcxPreviewTouchReduce(state, {
          type: "release",
          touches: 0,
        });
        expect(result.suppress).toBe(false);
        expect(result.state.phase).toBe("idle");
      }),
    );
  });
});
