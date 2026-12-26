import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppBootstrap } from "@/hooks/useAppBootstrap";
import {
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import { buildColumnScaleScript } from "@/services/columnScaleSync";
import { evalInColumn } from "@/services/columnWebview";
import type { Column, ColumnScale } from "@/types";

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => "1.0.0"),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => true),
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "android"),
}));

vi.mock("@/services/columnWebview", () => ({
  evalInColumn: vi.fn(),
}));

describe("useAppBootstrap（復元の完了とゲート）", () => {
  let onShownColumnsReady: () => void;
  let finishRestore: () => void;
  let failRestore: () => void;

  function setup() {
    const restoreColumns = vi.fn(
      (_topBarHeight: number, onReady: () => void) =>
        new Promise<void>((resolve, reject) => {
          onShownColumnsReady = onReady;
          finishRestore = resolve;
          failRestore = () => reject(new Error("boom"));
        }),
    );
    const rendered = renderHook(() =>
      useAppBootstrap({
        setIsMobile: vi.fn(),
        setProfileApiSupported: vi.fn(),
        loadSettings: vi.fn(),
        isLoaded: true,
        restoreColumns,
        topBarHeight: 32,
        columns: [],
        columnScale: undefined,
      }),
    );
    return { ...rendered, restoreColumns };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("起動直後は表示カラムの作成も全カラムの復元も未完了になっている", () => {
    const { result } = setup();
    expect(result.current.visibleColumnsReady).toBe(false);
    expect(result.current.columnsRestored).toBe(false);
  });

  it("表示されるカラムを作り終えると全カラムの作成を待たずに表示カラムの準備だけが完了になる", async () => {
    const { result } = setup();

    await act(async () => {
      onShownColumnsReady();
    });

    expect(result.current.visibleColumnsReady).toBe(true);
    expect(result.current.columnsRestored).toBe(false);
  });

  it("全カラムの作成が終わると復元の完了と表示カラムの準備が両方完了になる", async () => {
    const { result } = setup();

    await act(async () => {
      finishRestore();
    });

    expect(result.current.visibleColumnsReady).toBe(true);
    expect(result.current.columnsRestored).toBe(true);
  });

  it("復元が失敗しても両方のゲートが開く", async () => {
    const { result } = setup();

    await act(async () => {
      failRestore();
      await Promise.resolve();
    });

    expect(result.current.visibleColumnsReady).toBe(true);
    expect(result.current.columnsRestored).toBe(true);
  });
});

describe("useAppBootstrap（新しく作られたカラムの表示サイズ）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetColumnBuildRegistry();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(
    initial: { isLoaded: boolean; columnScale: ColumnScale },
    columns: Column[] = [],
  ) {
    return renderHook(
      ({ isLoaded, columnScale }) =>
        useAppBootstrap({
          setIsMobile: vi.fn(),
          setProfileApiSupported: vi.fn(),
          loadSettings: vi.fn(),
          isLoaded,
          restoreColumns: async () => {},
          topBarHeight: 32,
          columns,
          columnScale,
        }),
      { initialProps: initial },
    );
  }

  /** カラムが作られ、適用が終わるまで待ったときに送られたスクリプト（重複を除く） */
  function scriptsSentAfterBuild(): string[] {
    vi.mocked(evalInColumn).mockClear();
    recordColumnBuild("col-new", "sig");
    vi.advanceTimersByTime(60_000);
    return [
      ...new Set(vi.mocked(evalInColumn).mock.calls.map(([, sent]) => sent)),
    ];
  }

  it("表示サイズを標準以外にした状態でカラムが作られるとそのカラムに適用される", () => {
    setup({ isLoaded: true, columnScale: "large" });
    expect(scriptsSentAfterBuild()).toEqual([buildColumnScaleScript("large")]);
  });

  it("表示サイズが標準のまま変わっていないときカラムが作られても適用は行われない", () => {
    setup({ isLoaded: true, columnScale: "default" });
    expect(scriptsSentAfterBuild()).toEqual([]);
  });

  it("起動後に表示サイズが標準へ変わったとき、その後に作られたカラムにも標準が適用される", () => {
    const { rerender } = setup({ isLoaded: true, columnScale: "large" });
    rerender({ isLoaded: true, columnScale: "default" });
    expect(scriptsSentAfterBuild()).toEqual([
      buildColumnScaleScript("default"),
    ]);
  });

  it("表示サイズを変えてから標準へ戻したとき、その後に作られたカラムには標準が適用される", () => {
    const { rerender } = setup({ isLoaded: true, columnScale: "default" });
    rerender({ isLoaded: true, columnScale: "large" });
    rerender({ isLoaded: true, columnScale: "default" });
    expect(scriptsSentAfterBuild()).toEqual([
      buildColumnScaleScript("default"),
    ]);
  });

  it("表示サイズを変えると今あるカラムへすぐに送り、書き込みと行き違ったページのために時間をおいて送り直す", () => {
    const column = { id: "col-1" } as Column;
    const { rerender } = setup({ isLoaded: true, columnScale: "default" }, [
      column,
    ]);
    vi.advanceTimersByTime(60_000);
    vi.mocked(evalInColumn).mockClear();

    rerender({ isLoaded: true, columnScale: "large" });
    expect(evalInColumn).toHaveBeenCalledExactlyOnceWith(
      "col-1",
      buildColumnScaleScript("large"),
    );
    vi.advanceTimersByTime(60_000);
    expect(vi.mocked(evalInColumn).mock.calls.length).toBeGreaterThan(1);
  });

  it("設定の読み込みで値が決まっただけなら変わったとみなさない", () => {
    const { rerender } = setup({ isLoaded: false, columnScale: "large" });
    rerender({ isLoaded: true, columnScale: "default" });
    expect(scriptsSentAfterBuild()).toEqual([]);
  });
});
