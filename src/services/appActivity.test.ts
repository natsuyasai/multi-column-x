import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import {
  refreshAppActivity,
  startAndroidVisibilityWatcher,
} from "./appActivity";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
});

describe("デスクトップの活動状態の観測", () => {
  it("観測した前面と最小化の状態をストアへ流す", async () => {
    vi.mocked(invoke).mockResolvedValue({ appActive: false, minimized: true });

    await refreshAppActivity();

    expect(invoke).toHaveBeenCalledWith("get_app_activity");
    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: false,
      minimized: true,
    });
  });

  it("観測に失敗しても例外にせず前回の状態を保つ", async () => {
    useAutoReloadStore
      .getState()
      .setActivity({ appActive: false, minimized: true });
    vi.mocked(invoke).mockRejectedValue(new Error("fail"));

    await expect(refreshAppActivity()).resolves.toBeUndefined();

    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: false,
      minimized: true,
    });
  });
});

describe("Androidの活動状態の観測", () => {
  const setVisibility = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("画面が隠れたら最小化とみなし表示に戻ったら戻す", () => {
    setVisibility("visible");
    const stop = startAndroidVisibilityWatcher();

    setVisibility("hidden");
    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: true,
      minimized: true,
    });

    setVisibility("visible");
    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: true,
      minimized: false,
    });
    stop();
  });

  it("ネイティブから背面の通知を受けると最小化として扱い前面の通知で戻す", () => {
    setVisibility("visible");
    const stop = startAndroidVisibilityWatcher();

    window.__mcxSetAppForeground?.(false);
    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: true,
      minimized: true,
    });

    window.__mcxSetAppForeground?.(true);
    expect(useAutoReloadStore.getState().activity).toEqual({
      appActive: true,
      minimized: false,
    });
    stop();
  });

  it("背面の通知の後に表示状態が表示中のままでも最小化を保つ", () => {
    setVisibility("visible");
    const stop = startAndroidVisibilityWatcher();

    window.__mcxSetAppForeground?.(false);
    setVisibility("visible");
    expect(useAutoReloadStore.getState().activity.minimized).toBe(true);

    window.__mcxSetAppForeground?.(true);
    setVisibility("hidden");
    expect(useAutoReloadStore.getState().activity.minimized).toBe(true);
    setVisibility("visible");
    expect(useAutoReloadStore.getState().activity.minimized).toBe(false);
    stop();
  });

  it("同じ通知が重複しても状態は変わらず解除後は入口が消える", () => {
    setVisibility("visible");
    const stop = startAndroidVisibilityWatcher();

    window.__mcxSetAppForeground?.(false);
    window.__mcxSetAppForeground?.(false);
    expect(useAutoReloadStore.getState().activity.minimized).toBe(true);
    window.__mcxSetAppForeground?.(true);
    window.__mcxSetAppForeground?.(true);
    expect(useAutoReloadStore.getState().activity.minimized).toBe(false);

    stop();
    expect(window.__mcxSetAppForeground).toBeUndefined();
  });

  it("開始した時点で隠れていれば最小化として流し解除すると追従しない", () => {
    setVisibility("hidden");
    const stop = startAndroidVisibilityWatcher();
    expect(useAutoReloadStore.getState().activity.minimized).toBe(true);

    stop();
    setVisibility("visible");
    expect(useAutoReloadStore.getState().activity.minimized).toBe(true);
  });
});
