// 偽の MutationObserver でコールバックを捕まえ、ハブが変化の記録を読まない・渡さないことを検査する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

let capturedCallback: MutationCallback | null = null;

class FakeMutationObserver {
  constructor(callback: MutationCallback) {
    capturedCallback = callback;
  }
  observe(): void {}
  disconnect(): void {}
  takeRecords(): MutationRecord[] {
    return [];
  }
}

/** 反復・添字・length のアクセスを数える配列。 */
function createCountingRecords(): {
  records: MutationRecord[];
  accessCount: () => number;
} {
  let count = 0;
  const records = new Proxy([{} as MutationRecord], {
    get(target, prop, receiver) {
      count += 1;
      return Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      count += 1;
      return Reflect.has(target, prop);
    },
  });
  return { records, accessCount: () => count };
}

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function emit(records: MutationRecord[] = [{} as MutationRecord]): void {
  capturedCallback!(records, {} as MutationObserver);
}

describe("inject/dom_observer 変化の記録を保持しない", () => {
  beforeEach(async () => {
    vi.resetModules();
    capturedCallback = null;
    vi.stubGlobal("MutationObserver", FakeMutationObserver);
    delete (window as unknown as { __mcxDomObserver?: unknown })
      .__mcxDomObserver;
    await import("./dom_observer");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("描画が止まっている間に取り除かれた要素への参照を持ち続けない", async () => {
    const callback = vi.fn();
    window.__mcxDomObserver!.subscribe(callback);
    const { records, accessCount } = createCountingRecords();

    emit(records);
    emit(records);
    await waitForAnimationFrame();

    expect(accessCount()).toBe(0);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0]).toHaveLength(0);
  });

  it("描画が止まっている間の変化は描画の再開時に1回だけ通知される", async () => {
    const callback = vi.fn();
    window.__mcxDomObserver!.subscribe(callback);
    // rAF を保留して描画停止を模す
    const pending: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        pending.push(cb);
        return pending.length;
      });
    try {
      for (let i = 0; i < 50; i++) emit();
      expect(callback).not.toHaveBeenCalled();
      expect(pending).toHaveLength(1);

      pending.splice(0).forEach((cb) => cb(0));
      expect(callback).toHaveBeenCalledTimes(1);
    } finally {
      rafSpy.mockRestore();
    }
  });

  it("通知中に起きた変化は次のフレームで通知される", async () => {
    let reentered = false;
    const callback = vi.fn(() => {
      if (!reentered) {
        reentered = true;
        emit();
      }
    });
    window.__mcxDomObserver!.subscribe(callback);

    emit();
    await waitForAnimationFrame();
    await waitForAnimationFrame();

    expect(callback).toHaveBeenCalledTimes(2);
  });
});
