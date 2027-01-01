import { beforeEach, describe, expect, it } from "vitest";
import {
  enqueueColumnRebuild,
  isColumnRebuildRunning,
  isColumnRebuildSuperseded,
  resetColumnRebuildQueue,
  subscribeColumnRebuildStart,
  waitForColumnRebuilds,
} from "@/hooks/columnRebuildQueue";

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("columnRebuildQueue", () => {
  beforeEach(() => {
    resetColumnRebuildQueue();
  });

  it("待つものが無ければ要求した時点で始まる", () => {
    let started = false;
    void enqueueColumnRebuild(async () => {
      started = true;
    });
    expect(started).toBe(true);
  });

  it("前の作り直しが終わるまで次の作り直しは始まらない", async () => {
    const log: string[] = [];
    const gate = deferred();
    const first = enqueueColumnRebuild(async () => {
      log.push("1:開始");
      await gate.promise;
      log.push("1:終了");
    });
    const second = enqueueColumnRebuild(async () => {
      log.push("2:開始");
    });
    await Promise.resolve();
    expect(log).toEqual(["1:開始"]);

    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["1:開始", "1:終了", "2:開始"]);
  });

  it("次の要求が来た時点で実行中の作り直しは追い越されたことが分かる", async () => {
    const seen: boolean[] = [];
    const gate = deferred();
    const first = enqueueColumnRebuild(async () => {
      seen.push(isColumnRebuildSuperseded());
      await gate.promise;
      seen.push(isColumnRebuildSuperseded());
    });
    await Promise.resolve();
    const second = enqueueColumnRebuild(async () => {
      seen.push(isColumnRebuildSuperseded());
    });
    gate.resolve();
    await Promise.all([first, second]);
    expect(seen).toEqual([false, true, false]);
  });

  it("失敗は要求した側へ伝わり次の作り直しは実行される", async () => {
    const failed = enqueueColumnRebuild(async () => {
      throw new Error("boom");
    });
    let ran = false;
    const next = enqueueColumnRebuild(async () => {
      ran = true;
    });
    await expect(failed).rejects.toThrow("boom");
    await next;
    expect(ran).toBe(true);
  });

  it("待つ間に増えた作り直しも含めてすべて終わるまで待つ", async () => {
    const gate1 = deferred();
    const gate2 = deferred();
    let idle = false;
    void enqueueColumnRebuild(() => gate1.promise);
    const waiting = waitForColumnRebuilds().then(() => {
      idle = true;
    });
    const second = enqueueColumnRebuild(() => gate2.promise);
    gate1.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(idle).toBe(false);

    gate2.resolve();
    await second;
    await waiting;
    expect(idle).toBe(true);
  });
});

describe("columnRebuildQueue の開始通知", () => {
  beforeEach(() => {
    resetColumnRebuildQueue();
  });

  it("作り直しが始まるたびに通知し、終わるまで実行中になる", async () => {
    let starts = 0;
    const unsubscribe = subscribeColumnRebuildStart(() => (starts += 1));
    const gate = deferred();
    const first = enqueueColumnRebuild(() => gate.promise);
    const second = enqueueColumnRebuild(async () => {});
    expect(starts).toBe(1);
    expect(isColumnRebuildRunning()).toBe(true);

    gate.resolve();
    await Promise.all([first, second]);
    await waitForColumnRebuilds();

    expect(starts).toBe(2);
    expect(isColumnRebuildRunning()).toBe(false);
    unsubscribe();
    await enqueueColumnRebuild(async () => {});
    expect(starts).toBe(2);
  });
});
