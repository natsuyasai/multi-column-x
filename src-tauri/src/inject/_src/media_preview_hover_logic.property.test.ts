// ホバーの判断が、どんな順で出来事が起きても守る性質を検証する。
import { describe, it } from "vitest";
import fc from "fast-check";
import {
  MCX_PREVIEW_INITIAL_HOVER_STATE,
  mcxPreviewReduce,
  type McxPreviewHoverAction,
  type McxPreviewHoverInput,
  type McxPreviewHoverState,
} from "./media_preview_hover_logic";

const keyArbitrary = fc.constantFrom(null, "a", "b");

function moveArbitrary(
  pointerType: fc.Arbitrary<string>,
): fc.Arbitrary<McxPreviewHoverInput> {
  return fc.record({
    type: fc.constant("move" as const),
    x: fc.integer({ min: 0, max: 30 }),
    y: fc.integer({ min: 0, max: 30 }),
    key: keyArbitrary,
    pointerType,
    buttons: fc.constantFrom(0, 0, 0, 1),
    menuOpen: fc.constantFrom(false, false, false, true),
  });
}

function inputArbitrary(
  pointerType: fc.Arbitrary<string>,
): fc.Arbitrary<McxPreviewHoverInput> {
  return fc.oneof(
    { weight: 5, arbitrary: moveArbitrary(pointerType) },
    {
      weight: 3,
      arbitrary: fc.constant<McxPreviewHoverInput>({ type: "timer" }),
    },
    fc.record({ type: fc.constant("press" as const), key: keyArbitrary }),
    fc.constantFrom<McxPreviewHoverInput>(
      { type: "leave" },
      { type: "invalidate" },
      { type: "scroll" },
      { type: "ended" },
    ),
  );
}

const anyInputs = fc.array(
  inputArbitrary(fc.constantFrom("mouse", "mouse", "touch", "pen")),
  { maxLength: 40 },
);

function run(inputs: McxPreviewHoverInput[]): {
  state: McxPreviewHoverState;
  steps: { input: McxPreviewHoverInput; actions: McxPreviewHoverAction[] }[];
} {
  let state = MCX_PREVIEW_INITIAL_HOVER_STATE;
  const steps = inputs.map((input) => {
    const result = mcxPreviewReduce(state, input);
    state = result.state;
    return { input, actions: result.actions };
  });
  return { state, steps };
}

describe("ホバーの判断の性質", () => {
  it("マウス以外の移動だけでは拡大表示を出さない", () => {
    fc.assert(
      fc.property(
        fc.array(inputArbitrary(fc.constantFrom("touch", "pen")), {
          maxLength: 40,
        }),
        (inputs) =>
          run(inputs).steps.every((step) =>
            step.actions.every((action) => action.type !== "show"),
          ),
      ),
    );
  });

  it("対象が無効になった直後やページの外へ出た直後の時間切れでは出さない", () => {
    fc.assert(
      fc.property(
        anyInputs,
        fc.constantFrom(
          "invalidate" as const,
          "scroll" as const,
          "leave" as const,
        ),
        (inputs, type) => {
          const { steps } = run([...inputs, { type }, { type: "timer" }]);
          return steps[steps.length - 1].actions.length === 0;
        },
      ),
    );
  });

  it("スクロールの後の最初の移動で始める待ちは、次のスクロールで必ず取り消される", () => {
    fc.assert(
      fc.property(anyInputs, (inputs) => {
        const { steps } = run([
          ...inputs,
          { type: "scroll" },
          {
            type: "move",
            x: 0,
            y: 0,
            key: "a",
            pointerType: "mouse",
            buttons: 0,
            menuOpen: false,
          },
          { type: "scroll" },
          { type: "timer" },
        ]);
        return steps[steps.length - 1].actions.length === 0;
      }),
    );
  });

  it("出す指示と閉じる指示は交互になり、同時に2つ出さない", () => {
    fc.assert(
      fc.property(anyInputs, (inputs) => {
        let open = false;
        for (const step of run(inputs).steps) {
          if (step.input.type === "ended") open = false;
          for (const action of step.actions) {
            if (action.type === "show") {
              if (open) return false;
              open = true;
            }
            if (action.type === "close") {
              if (!open) return false;
              open = false;
            }
          }
        }
        return true;
      }),
    );
  });
});
