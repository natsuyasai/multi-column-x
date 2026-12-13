import fc from "fast-check";
import { describe, it } from "vitest";
import { runSeriallyWithInterval } from "./serialRunner";

describe("runSeriallyWithInterval のプロパティ", () => {
  it("任意の所要時間で開始間隔は常に指定間隔以上で同時実行は1件以下で全件が実行される", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 5000 }), {
          minLength: 1,
          maxLength: 12,
        }),
        fc.integer({ min: 1, max: 3000 }),
        async (durations, gap) => {
          let clock = 0;
          let running = 0;
          let maxRunning = 0;
          const starts: number[] = [];
          await runSeriallyWithInterval(
            durations,
            async (duration) => {
              running += 1;
              maxRunning = Math.max(maxRunning, running);
              starts.push(clock);
              clock += duration;
              running -= 1;
            },
            gap,
            {
              now: () => clock,
              sleep: async (ms) => {
                clock += ms;
              },
            },
          );
          if (starts.length !== durations.length) return false;
          if (maxRunning > 1) return false;
          return starts.every((t, i) => i === 0 || t - starts[i - 1] >= gap);
        },
      ),
    );
  });
});
