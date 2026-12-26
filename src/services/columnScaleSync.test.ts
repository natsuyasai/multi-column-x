import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearColumnBuild,
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import {
  buildColumnScaleScript,
  startColumnScaleSync,
} from "@/services/columnScaleSync";
import { evalInColumn } from "@/services/columnWebview";
import type { ColumnScale } from "@/types";

vi.mock("@/services/columnWebview", () => ({
  evalInColumn: vi.fn().mockResolvedValue(undefined),
}));

const mockEval = vi.mocked(evalInColumn);

describe("startColumnScaleSync", () => {
  let scale: ColumnScale | null;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    mockEval.mockClear();
    resetColumnBuildRegistry();
    scale = "large";
    stop = startColumnScaleSync(() => scale).stop;
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("カラムが作られるとそのカラムに表示サイズが適用される", () => {
    recordColumnBuild("col-1", "sig");
    vi.advanceTimersByTime(60_000);
    expect(mockEval).toHaveBeenCalledWith(
      "col-1",
      buildColumnScaleScript("large"),
    );
  });

  it("ページの準備が遅れても届くよう時間をおいて複数回適用する", () => {
    recordColumnBuild("col-1", "sig");
    expect(mockEval).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_000);
    const early = mockEval.mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect(early).toBeGreaterThan(0);
    expect(mockEval.mock.calls.length).toBeGreaterThan(early);
  });

  it("適用の必要が無いときは何も送らない", () => {
    scale = null;
    recordColumnBuild("col-1", "sig");
    vi.advanceTimersByTime(60_000);
    expect(mockEval).not.toHaveBeenCalled();
  });

  it("適用を待つ間に表示サイズが変わったら送る時点の値を適用する", () => {
    recordColumnBuild("col-1", "sig");
    scale = "small";
    vi.advanceTimersByTime(60_000);
    expect(new Set(mockEval.mock.calls.map((c) => c[1]))).toEqual(
      new Set([buildColumnScaleScript("small")]),
    );
  });

  it("適用を待つ間にカラムが破棄されたら残りの適用は行わない", () => {
    recordColumnBuild("col-1", "sig");
    recordColumnBuild("col-2", "sig");
    clearColumnBuild("col-1");
    vi.advanceTimersByTime(60_000);
    expect(new Set(mockEval.mock.calls.map((c) => c[0]))).toEqual(
      new Set(["col-2"]),
    );
  });

  it("適用を待つ間にカラムが作り直されたら新しい表示を基準にやり直す", () => {
    recordColumnBuild("col-1", "sig");
    vi.advanceTimersByTime(60_000);
    const full = mockEval.mock.calls.length;
    mockEval.mockClear();

    recordColumnBuild("col-1", "sig");
    vi.advanceTimersByTime(1_500);
    recordColumnBuild("col-1", "sig");
    vi.advanceTimersByTime(1_500);
    expect(mockEval).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(mockEval).toHaveBeenCalledTimes(full);
  });

  it("停止すると待っている適用も新しいカラムへの適用も行わない", () => {
    recordColumnBuild("col-1", "sig");
    stop();
    recordColumnBuild("col-2", "sig");
    vi.advanceTimersByTime(60_000);
    expect(mockEval).not.toHaveBeenCalled();
  });
});

describe("buildColumnScaleScript", () => {
  /** 同じアカウントのカラムが共有する保存領域（IndexedDB と localStorage） */
  interface Profile {
    /** undefined は x.com がまだ DB を作っていない状態 */
    settings: { local?: Record<string, unknown> } | null | undefined;
    storage: Map<string, string>;
  }

  function createProfile(settings: Profile["settings"]): Profile {
    return { settings, storage: new Map() };
  }

  function request<T>(result: T) {
    const req: { result: T; onsuccess?: (e: unknown) => void } = { result };
    queueMicrotask(() => req.onsuccess?.({ target: req }));
    return req;
  }

  /** hostname のページで、loadedAt に読み込みを始めたカラムとしてスクリプトを実行する */
  async function run(
    profile: Profile,
    {
      hostname = "x.com",
      loadedAt = 0,
      now = 1_000,
      session = new Map<string, string>(),
    } = {},
  ) {
    const reload = vi.fn();
    const open = vi.fn(() => {
      const store = {
        get: () => request(profile.settings ?? undefined),
        put: (value: Profile["settings"]) => {
          profile.settings = value;
          return request(undefined);
        },
      };
      return request({
        objectStoreNames: { contains: () => true },
        transaction: () => ({ objectStore: () => store }),
        close: () => {},
      });
    });
    const indexedDB = {
      databases: async () => {
        if (hostname === "") throw new Error("SecurityError");
        return profile.settings === undefined ? [] : [{ name: "localforage" }];
      },
      open,
    };
    const storageOf = (map: Map<string, string>) => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: unknown) => map.set(k, String(v)),
    });
    new Function(
      "indexedDB",
      "location",
      "localStorage",
      "sessionStorage",
      "performance",
      "Date",
      buildColumnScaleScript("large"),
    )(
      indexedDB,
      { hostname, reload },
      storageOf(profile.storage),
      storageOf(session),
      { timeOrigin: loadedAt },
      { now: () => now },
    );
    await new Promise((r) => setTimeout(r, 0));
    return { reload, open };
  }

  it("別の表示サイズが保存されていれば書き換えて再読み込みする", async () => {
    const profile = createProfile({ local: { scale: "default", other: 1 } });
    const { reload } = await run(profile);
    expect(profile.settings?.local).toMatchObject({ scale: "large", other: 1 });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("適用済みのページへ再び送っても再読み込みしない", async () => {
    const profile = createProfile({ local: { scale: "default" } });
    await run(profile, { loadedAt: 0, now: 1_000 });
    const { reload } = await run(profile, { loadedAt: 1_100, now: 3_000 });
    expect(reload).not.toHaveBeenCalled();
  });

  it("同じアカウントの別のカラムが書き込む前に読み込んでいたページも再読み込みする", async () => {
    const profile = createProfile({ local: { scale: "default" } });
    await run(profile, { loadedAt: 0, now: 1_000 });
    const { reload } = await run(profile, { loadedAt: 900, now: 2_000 });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("端末の時計が戻って書き込み時刻が未来になっても再読み込みは1回だけになる", async () => {
    const profile = createProfile({ local: { scale: "default" } });
    await run(profile, { loadedAt: 0, now: 9_000 });
    const session = new Map<string, string>();
    const first = await run(profile, { loadedAt: 2_000, session });
    const second = await run(profile, { loadedAt: 3_000, session });
    expect(first.reload).toHaveBeenCalledOnce();
    expect(second.reload).not.toHaveBeenCalled();
  });

  it("アプリが書き込んでいない保存値が既に同じなら再読み込みしない", async () => {
    const { reload } = await run(createProfile({ local: { scale: "large" } }));
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ["保存領域がまだ無いページ", undefined, "x.com"],
    ["遷移前の空のページ", null, ""],
    ["x.com 以外のページ", { local: { scale: "default" } }, "example.com"],
    ["名前が似た別のサイト", { local: { scale: "default" } }, "evilx.com"],
  ])(
    "%s では保存領域を開かず書き込まない",
    async (_name, settings, hostname) => {
      const profile = createProfile(settings);
      const { reload, open } = await run(profile, { hostname });
      expect(open).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(profile.settings).toBe(settings);
    },
  );
});
