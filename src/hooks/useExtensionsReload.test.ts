import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    mockEval.mockReset();
    useAppStore.setState({ columns: [makeColumn("a"), makeColumn("b")] });
  });

  it("全カラムにページ再読込を送る", async () => {
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => result.current());
    expect(mockEval).toHaveBeenCalledTimes(2);
    expect(mockEval).toHaveBeenCalledWith("a", WEBVIEW_SCRIPTS.RELOAD_PAGE);
    expect(mockEval).toHaveBeenCalledWith("b", WEBVIEW_SCRIPTS.RELOAD_PAGE);
  });

  it("送信中に重ねて呼んでも二重には送らない", async () => {
    let release: () => void = () => {};
    mockEval.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }) as never,
    );
    const { result } = renderHook(() => useExtensionsReload());
    act(() => result.current());
    act(() => result.current());
    expect(mockEval).toHaveBeenCalledTimes(2);
    await act(async () => release());
  });

  it("送信完了後は再度送れる", async () => {
    mockEval.mockResolvedValue(undefined as never);
    const { result } = renderHook(() => useExtensionsReload());
    await act(async () => result.current());
    await act(async () => result.current());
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
      await act(async () => result.current());
      await new Promise((resolve) => setTimeout(resolve, 0));
      mockEval.mockClear();
      await act(async () => result.current());
      expect(mockEval).toHaveBeenCalledTimes(2);
      expect(rejections).toHaveLength(1);
    } finally {
      proc.removeAllListeners("unhandledRejection");
      original.forEach((l) => proc.on("unhandledRejection", l));
    }
  });
});
