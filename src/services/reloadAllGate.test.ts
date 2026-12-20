import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import {
  endReloadAll,
  resetReloadAllGateForTests,
  tryBeginReloadAll,
} from "./reloadAllGate";

describe("reloadAllGate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetReloadAllGateForTests();
  });
  afterEach(() => {
    resetReloadAllGateForTests();
    vi.useRealTimers();
  });

  it("実行中は受け付けず状態は実行中になる", () => {
    expect(tryBeginReloadAll()).toBe(true);
    expect(useAutoReloadStore.getState().reloadAllPhase).toBe("running");
    expect(tryBeginReloadAll()).toBe(false);
  });

  it("完了から29秒後は受け付けず30秒後に受け付ける", () => {
    tryBeginReloadAll();
    endReloadAll();
    expect(useAutoReloadStore.getState().reloadAllPhase).toBe("cooldown");

    vi.advanceTimersByTime(29_000);
    expect(tryBeginReloadAll()).toBe(false);

    vi.advanceTimersByTime(1_000);
    expect(useAutoReloadStore.getState().reloadAllPhase).toBe("idle");
    expect(tryBeginReloadAll()).toBe(true);
  });
});
