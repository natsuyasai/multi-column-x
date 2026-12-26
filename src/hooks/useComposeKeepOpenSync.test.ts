import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { useComposeKeepOpenSync } from "./useComposeKeepOpenSync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const mockListen = vi.mocked(listen);
let requestKeepOpen: (enabled: boolean) => void;

const SETTINGS = {
  ...DEFAULT_GLOBAL_SETTINGS,
  hideAdEnabled: false,
  ngWords: ["spam"],
};

function syncCalls(): unknown[] {
  return mockInvoke.mock.calls
    .filter(([cmd]) => cmd === "sync_compose_keep_open")
    .map(([, args]) => args);
}

beforeEach(() => {
  mockInvoke.mockReset().mockResolvedValue(undefined);
  mockListen.mockReset().mockImplementation((event, handler) => {
    if (event === "compose-keep-open-requested") {
      requestKeepOpen = (enabled) =>
        handler({ event, id: 0, payload: enabled as never });
    }
    return Promise.resolve(() => {});
  });
  useAppStore.setState({
    isLoaded: true,
    isMobile: false,
    settingsSaveBlocked: false,
    restoreInProgress: false,
    accounts: [],
    columns: [],
    globalSettings: SETTINGS,
  });
});

describe("useComposeKeepOpenSync", () => {
  it("ピン留めボタンを押すと値が切り替わって保存される", async () => {
    renderHook(() => useComposeKeepOpenSync());

    act(() => requestKeepOpen(false));
    await act(() => useAppStore.getState().flushPendingSaves());

    expect(mockInvoke).toHaveBeenCalledWith("save_settings", {
      settings: {
        accounts: [],
        columns: [],
        globalSettings: { ...SETTINGS, composeKeepOpen: false },
      },
    });
    expect(syncCalls()).toEqual([{ enabled: true }, { enabled: false }]);
  });

  it("続けて 2 回押したとき、最後に押した値になる", async () => {
    renderHook(() => useComposeKeepOpenSync());

    act(() => requestKeepOpen(false));
    act(() => requestKeepOpen(true));
    await act(() => useAppStore.getState().flushPendingSaves());

    expect(useAppStore.getState().globalSettings.composeKeepOpen).toBe(true);
    expect(syncCalls().slice(-1)).toEqual([{ enabled: true }]);
  });

  it("アプリ設定の適用で変わった値を投稿ウィンドウへ 1 回送る", async () => {
    renderHook(() => useComposeKeepOpenSync());
    mockInvoke.mockClear();

    act(() =>
      useAppStore.getState().updateGlobalSettings({ composeKeepOpen: false }),
    );

    await waitFor(() => expect(syncCalls()).toEqual([{ enabled: false }]));
  });

  it("バックアップの復元で変わった値を投稿ウィンドウへ 1 回送る", () => {
    renderHook(() => useComposeKeepOpenSync());
    mockInvoke.mockClear();

    act(() =>
      useAppStore.getState().applyRestoredSettings({
        accounts: [],
        columns: [],
        globalSettings: { ...SETTINGS, composeKeepOpen: false },
      }),
    );

    expect(syncCalls()).toEqual([{ enabled: false }]);
  });

  it("値が変わっていないのに sync を繰り返さない", () => {
    const { rerender } = renderHook(() => useComposeKeepOpenSync());

    rerender();
    act(() =>
      useAppStore.getState().updateGlobalSettings({ hideAdEnabled: true }),
    );

    expect(syncCalls()).toEqual([{ enabled: true }]);
  });

  it.each([
    ["設定の読み込み前", { isLoaded: false }],
    ["モバイル", { isMobile: true }],
  ])("%sは sync を呼ばない", (_, state) => {
    useAppStore.setState(state);

    renderHook(() => useComposeKeepOpenSync());

    expect(syncCalls()).toEqual([]);
    expect(mockListen).not.toHaveBeenCalled();
  });

  it("設定を読み込んだら保存されている値を送る", () => {
    useAppStore.setState({ isLoaded: false });
    renderHook(() => useComposeKeepOpenSync());

    act(() =>
      useAppStore.setState({
        isLoaded: true,
        globalSettings: { ...SETTINGS, composeKeepOpen: false },
      }),
    );

    expect(syncCalls()).toEqual([{ enabled: false }]);
  });
});
