import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { waitForDesktopLogin } from "./accountWindowFlows";
import { useAccountAddition } from "./useAccountAddition";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: { getByLabel: vi.fn() },
}));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const mockListen = vi.mocked(listen);
const mockGetByLabel = vi.mocked(WebviewWindow.getByLabel);

type Win = Awaited<ReturnType<typeof WebviewWindow.getByLabel>>;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function pendingNow() {
  return useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
}

function failDeletion() {
  mockInvoke.mockImplementation(async (cmd) => {
    if (cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA) throw new Error("locked");
    return undefined;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockListen.mockResolvedValue(() => {});
  mockGetByLabel.mockResolvedValue(null);
  useAppStore.setState({
    accounts: [],
    globalSettings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      pendingDataDirectoryDeletions: [],
    },
  });
});

describe("アカウント追加のキャンセル時の保存先削除", () => {
  it("名前入力のキャンセルで削除に失敗したら削除予定に登録する", async () => {
    failDeletion();
    const { result } = renderHook(() =>
      useAccountAddition({
        isAddingRef: { current: false },
        isMobile: true,
        pendingAccountName: {
          accountId: "acc-new",
          dataDirectory: "/data/acc-new",
          windowLabel: "add-account",
          defaultValue: "a",
        },
        setPendingAccountName: () => {},
        addAccount: () => {},
      }),
    );

    await act(async () => {
      result.current.cancelAccountName();
      await flush();
    });

    expect(pendingNow()).toEqual(["/data/acc-new"]);
  });

  it("ログインウィンドウが取得できなければキャンセル扱いで終わり、削除の失敗は削除予定に登録する", async () => {
    failDeletion();

    await expect(
      waitForDesktopLogin("/data/acc-new", "add-account", () => {}),
    ).rejects.toThrow();
    await flush();

    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.DELETE_ACCOUNT_DATA, {
      dataDirectory: "/data/acc-new",
    });
    expect(pendingNow()).toEqual(["/data/acc-new"]);
  });

  it("ログイン完了後にウィンドウが無いと分かっても保存先は消さない", async () => {
    let complete!: () => void;
    mockListen.mockImplementation(async (_event, handler) => {
      complete = () => handler({ payload: { xUserId: null } } as never);
      return () => {};
    });
    let resolveWindow!: (win: Win) => void;
    mockGetByLabel.mockReturnValue(
      new Promise<Win>((resolve) => {
        resolveWindow = resolve;
      }),
    );
    const done = waitForDesktopLogin("/data/acc-new", "add-account", () => {});
    await flush();

    complete();
    await done;
    resolveWindow(null);
    await flush();

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ログイン完了の後に成立した破棄の購読はすぐ解除する", async () => {
    let complete!: () => void;
    mockListen.mockImplementation(async (_event, handler) => {
      complete = () => handler({ payload: { xUserId: null } } as never);
      return () => {};
    });
    const unlisten = vi.fn();
    let resolveWindow!: (win: Win) => void;
    mockGetByLabel.mockReturnValue(
      new Promise<Win>((resolve) => {
        resolveWindow = resolve;
      }),
    );
    const done = waitForDesktopLogin("/data/acc-new", "add-account", () => {});
    await flush();

    complete();
    await done;
    resolveWindow({ once: vi.fn(async () => unlisten) } as unknown as Win);
    await flush();

    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
