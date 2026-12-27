import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEBVIEW_SCRIPTS } from "@/constants/ipc";
import { useExtensionsReload } from "@/hooks/useExtensionsReload";
import { evalInColumn } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Column } from "@/types";

vi.mock("@/services/columnWebview", () => ({
  evalInColumn: vi.fn(),
}));

/** テストで使う Node の process の最小限の型（@types/node を入れていないため） */
interface NodeProcessLike {
  listeners(event: string): ((...args: never[]) => void)[];
  removeAllListeners(event: string): void;
  on(event: string, listener: (...args: never[]) => void): void;
}

const mockEval = vi.mocked(evalInColumn);

function makeColumn(id: string): Column {
  return {
    id,
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

describe("useExtensionsReload", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockEval.mockReset();
    useAppStore.setState({ columns: [makeColumn("a"), makeColumn("b")] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** 一斉読み込みの間隔（1 秒 × 件数）を進めて、再読込の送信が終わるまで待つ */
  async function runReload(call: () => void, columnCount = 2) {
    await act(async () => {
      call();
      await vi.advanceTimersByTimeAsync(1000 * columnCount);
    });
  }

  it("拡張機能の変更後は全カラムを1秒間隔で1件ずつ再読込する", async () => {
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => {
      result.current();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockEval.mock.calls.map((c) => c[0])).toEqual(["a"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(mockEval.mock.calls.map((c) => c[0])).toEqual(["a"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockEval.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
  });

  it("再読込の順番が来るまでに削除されたカラムには送らず待たずに次のカラムへ送る", async () => {
    useAppStore.setState({
      columns: [makeColumn("a"), makeColumn("b"), makeColumn("c")],
    });
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => {
      result.current();
      await vi.advanceTimersByTimeAsync(0);
    });
    // a の送信後、順番が来る前に b が削除された
    useAppStore.setState({ columns: [makeColumn("a"), makeColumn("c")] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mockEval.mock.calls.map((c) => c[0])).toEqual(["a", "c"]);
  });

  it("全カラムにページ再読込を送る", async () => {
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await runReload(result.current);
    expect(mockEval).toHaveBeenCalledTimes(2);
    expect(mockEval).toHaveBeenCalledWith("a", WEBVIEW_SCRIPTS.RELOAD_PAGE);
    expect(mockEval).toHaveBeenCalledWith("b", WEBVIEW_SCRIPTS.RELOAD_PAGE);
  });

  it("再読込の途中で続けて変更しても、終わった後に1周だけ1秒間隔でやり直す", async () => {
    const sentAt: [string, number][] = [];
    const start = Date.now();
    mockEval.mockImplementation((async (id: string) => {
      sentAt.push([id, Date.now() - start]);
    }) as never);
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => {
      result.current();
      await vi.advanceTimersByTimeAsync(500);
      result.current();
      result.current();
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(sentAt).toEqual([
      ["a", 0],
      ["b", 1000],
      ["a", 2000],
      ["b", 3000],
    ]);
  });

  it("送信中に重ねて呼んでも同時には送らない", async () => {
    let release: () => void = () => {};
    mockEval.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }) as never,
    );
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => {
      result.current();
      result.current();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockEval).toHaveBeenCalledTimes(1);
    // 応答が返るまでは、時間が経っても次を送らない
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(mockEval).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockEval).toHaveBeenCalledTimes(2);
  });

  it("送信完了後は再度送れる", async () => {
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await runReload(result.current);
    await runReload(result.current);
    expect(mockEval).toHaveBeenCalledTimes(4);
  });

  it("evalInColumnが失敗してもフラグが解除され次回送れる", async () => {
    // フックは失敗を握りつぶさず void 呼び出しにするため未処理の拒否が発生する。
    // 発生すること自体は仕様なので、このテストの間だけ vitest の検知を外して捕捉する。
    const proc = (globalThis as unknown as { process: NodeProcessLike })
      .process;
    const original = proc.listeners("unhandledRejection");
    proc.removeAllListeners("unhandledRejection");
    const rejections: unknown[] = [];
    proc.on("unhandledRejection", (reason: unknown) => rejections.push(reason));
    try {
      mockEval.mockRejectedValueOnce(new Error("boom"));
      mockEval.mockResolvedValue(undefined as never);
      const { result } = renderHook(() => useExtensionsReload());
      await runReload(result.current);
      await vi.advanceTimersByTimeAsync(0);
      expect(mockEval).toHaveBeenCalledTimes(2);
      mockEval.mockClear();
      await runReload(result.current);
      expect(mockEval).toHaveBeenCalledTimes(2);
      expect(rejections).toHaveLength(1);
    } finally {
      proc.removeAllListeners("unhandledRejection");
      original.forEach((l) => proc.on("unhandledRejection", l));
    }
  });
});
