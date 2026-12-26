import { describe, expect, it } from "vitest";
import { serializeByKey } from "./serializeByKey";

function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("serializeByKey", () => {
  it("待つものが無ければその場で始める", () => {
    const run = serializeByKey();
    let started = false;
    void run("a", async () => {
      started = true;
    });
    expect(started).toBe(true);
  });

  it("同じキーの処理は前の処理が終わってから要求順に実行する", async () => {
    const run = serializeByKey();
    const first = deferred();
    const log: string[] = [];
    void run("a", async () => {
      await first.promise;
      log.push("1");
    });
    void run("a", async () => void log.push("2"));
    const last = run("a", async () => void log.push("3"));
    await flush();
    expect(log).toEqual([]);

    first.resolve();
    await last;
    expect(log).toEqual(["1", "2", "3"]);
  });

  it("別のキーの処理は待たない", async () => {
    const run = serializeByKey();
    const first = deferred();
    void run("a", () => first.promise);
    await expect(run("b", async () => "b")).resolves.toBe("b");
    first.resolve();
  });

  it("前の処理が失敗しても次を実行し、失敗は要求した側だけに返す", async () => {
    const run = serializeByKey();
    const first = deferred();
    const failed = run("a", () => first.promise);
    const next = run("a", async () => "次");
    first.reject(new Error("失敗"));
    await expect(failed).rejects.toThrow("失敗");
    await expect(next).resolves.toBe("次");
  });
});
