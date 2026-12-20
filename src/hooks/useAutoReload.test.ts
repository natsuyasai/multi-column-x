import { renderHook, act } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { useAutoReload } from "./useAutoReload";

describe("useAutoReload", () => {
  beforeEach(() => {
    useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
  });

  it("無効時はremainingとpauseがnullになる", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { "col-1": { remaining: 30, pause: null, queued: false } },
        {},
      );
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: false, intervalSec: 60 }),
    );
    expect(result.current).toEqual({
      remaining: null,
      pause: null,
      queued: false,
    });
  });

  it("有効で順番待ちのカラムはqueuedがtrueで返る", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { "col-1": { remaining: 0, pause: null, queued: true } },
        {},
      );
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: true, intervalSec: 60 }),
    );
    expect(result.current).toEqual({
      remaining: 0,
      pause: null,
      queued: true,
    });
  });

  it("無効なら順番待ちのカラムでもqueuedはfalseになる", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { "col-1": { remaining: 0, pause: null, queued: true } },
        {},
      );
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: false, intervalSec: 60 }),
    );
    expect(result.current.queued).toBe(false);
  });

  it("intervalSecが0以下なら無効扱いになる", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { "col-1": { remaining: 30, pause: null, queued: false } },
        {},
      );
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: true, intervalSec: 0 }),
    );
    expect(result.current.remaining).toBeNull();
  });

  it("ストアにビューが無いカラムはremainingがnullになる", () => {
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: true, intervalSec: 60 }),
    );
    expect(result.current.remaining).toBeNull();
  });

  it("ストアのビューが残り秒数と一時停止として返る", () => {
    useAutoReloadStore.getState().setSnapshot(
      {
        "col-1": { remaining: 42, pause: null, queued: false },
        "col-2": { remaining: 0, pause: { reason: "hidden" }, queued: false },
      },
      {},
    );
    const a = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: true, intervalSec: 60 }),
    );
    const b = renderHook(() =>
      useAutoReload({ columnId: "col-2", enabled: true, intervalSec: 60 }),
    );
    expect(a.result.current).toEqual({
      remaining: 42,
      pause: null,
      queued: false,
    });
    expect(b.result.current.pause).toEqual({ reason: "hidden" });
  });

  it("ストアの更新に追従して残り秒数が変わる", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        { "col-1": { remaining: 42, pause: null, queued: false } },
        {},
      );
    const { result } = renderHook(() =>
      useAutoReload({ columnId: "col-1", enabled: true, intervalSec: 60 }),
    );
    act(() => {
      useAutoReloadStore
        .getState()
        .setSnapshot(
          { "col-1": { remaining: 41, pause: null, queued: false } },
          {},
        );
    });
    expect(result.current.remaining).toBe(41);
  });
});
