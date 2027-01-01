import { invoke } from "@tauri-apps/api/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useNativeWayland } from "@/hooks/useNativeWayland";
import { useAppStore } from "@/store/useAppStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);

function setup(isLinux = true) {
  return renderHook(
    ({ enabled }) => useNativeWayland({ isLinux, isLoaded: true, enabled }),
    { initialProps: { enabled: true } },
  );
}

describe("useNativeWayland", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(true);
  });

  it("linuxでは実際に使われているかを1回だけ読み、設定が変わっても起動時の値を保つ", async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.active).toBe(true));

    rerender({ enabled: false });

    expect(result.current.startupEnabled).toBe(true);
    expect(mockInvoke.mock.calls).toEqual([
      [IPC_COMMANDS.IS_NATIVE_WAYLAND_ACTIVE],
    ]);
  });

  it("linux以外では問い合わせない", () => {
    const { result } = setup(false);
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(result.current.active).toBeNull();
  });

  it("コマンドが失敗したときは使われていない扱いにする", async () => {
    mockInvoke.mockRejectedValue("denied");
    const { result } = setup();
    await waitFor(() => expect(result.current.active).toBe(false));
  });

  it("保存が終わってから再起動を要求し、失敗した内容を保持する", async () => {
    let finishSave = () => {};
    const saving = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const flush = vi
      .spyOn(useAppStore.getState(), "flushPendingSaves")
      .mockReturnValue(saving);
    const failure = { code: "relaunch.appImageMissing", detail: "/a" };
    const { result } = setup();
    await waitFor(() => expect(result.current.active).toBe(true));
    mockInvoke.mockRejectedValue(failure);

    await act(async () => result.current.relaunchApp());
    expect(mockInvoke).not.toHaveBeenCalledWith(IPC_COMMANDS.RELAUNCH_APP);

    await act(async () => finishSave());
    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.RELAUNCH_APP);
    expect(result.current.relaunchError).toEqual(failure);
    flush.mockRestore();
  });
});
