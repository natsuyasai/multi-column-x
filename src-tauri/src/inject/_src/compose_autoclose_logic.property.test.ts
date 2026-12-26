import { describe, it } from "vitest";
import fc from "fast-check";
import {
  COMPOSE_AUTO_CLOSE_DELAY_MS,
  createComposeAutoClose,
} from "./compose_autoclose_logic";

type Step =
  | { type: "start" | "finish" | "hidden" | "togglePin" }
  | { type: "advance"; ms: number }
  | { type: "composer"; state: McxComposerState };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    type: fc.constantFrom(
      "start" as const,
      "finish" as const,
      "hidden" as const,
      "togglePin" as const,
    ),
  }),
  fc.record({
    type: fc.constant("advance" as const),
    ms: fc.integer({ min: 0, max: 2500 }),
  }),
  fc.record({
    type: fc.constant("composer" as const),
    state: fc.constantFrom<McxComposerState>("empty", "filled", "unknown"),
  }),
);

interface Close {
  keepOpen: boolean;
  inFlight: number;
  sinceFinish: number;
  batch: number;
}

/** 出来事の列を手元の時計で実行し、閉じたときの状況を返す */
function run(steps: Step[], initialKeepOpen: boolean): Close[] {
  let now = 0;
  let timers: { at: number; callback: () => void }[] = [];
  let keepOpen = initialKeepOpen;
  let composer: McxComposerState = "empty";
  let inFlight = 0;
  let lastFinish = 0;
  let batch = 0;
  const closes: Close[] = [];

  const autoClose = createComposeAutoClose({
    keepOpen: () => keepOpen,
    composerState: () => composer,
    close: () =>
      closes.push({
        keepOpen,
        inFlight,
        sinceFinish: now - lastFinish,
        batch,
      }),
    schedule: (callback, delayMs) => {
      const timer = { at: now + delayMs, callback };
      timers.push(timer);
      return () => {
        timers = timers.filter((other) => other !== timer);
      };
    },
  });

  function advance(ms: number): void {
    const end = now + ms;
    for (;;) {
      const due = timers
        .filter((timer) => timer.at <= end)
        .sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((timer) => timer !== due);
      now = due.at;
      due.callback();
    }
    now = end;
  }

  for (const step of steps) {
    if (step.type === "advance") advance(step.ms);
    else if (step.type === "composer") composer = step.state;
    else if (step.type === "togglePin") keepOpen = !keepOpen;
    else if (step.type === "hidden") autoClose.windowHidden();
    else if (step.type === "start") {
      if (inFlight === 0) batch++;
      inFlight++;
      autoClose.sendStarted();
    } else if (inFlight > 0) {
      inFlight--;
      lastFinish = now;
      autoClose.sendFinished();
    }
  }
  advance(COMPOSE_AUTO_CLOSE_DELAY_MS);
  return closes;
}

const stepsArb = fc.array(stepArb, { maxLength: 60 });

describe("自動で閉じる判断の性質", () => {
  it("ピンがオンなら任意の出来事の列で閉じない", () => {
    fc.assert(
      fc.property(stepsArb, (steps) => {
        const pinned = steps.filter((step) => step.type !== "togglePin");
        return run(pinned, true).length === 0;
      }),
    );
  });

  it("閉じるのは送信中が 0 件で、最後の送信終了から 1 秒以上たったときだけ", () => {
    fc.assert(
      fc.property(stepsArb, fc.boolean(), (steps, keepOpen) =>
        run(steps, keepOpen).every(
          (close) =>
            !close.keepOpen &&
            close.inFlight === 0 &&
            close.batch > 0 &&
            close.sinceFinish >= 1000,
        ),
      ),
    );
  });

  it("1 回の送信のまとまりで閉じるのは多くても 1 回", () => {
    fc.assert(
      fc.property(stepsArb, fc.boolean(), (steps, keepOpen) => {
        const batches = run(steps, keepOpen).map((close) => close.batch);
        return new Set(batches).size === batches.length;
      }),
    );
  });
});
