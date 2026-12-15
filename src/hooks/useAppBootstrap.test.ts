import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppBootstrap } from "@/hooks/useAppBootstrap";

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
