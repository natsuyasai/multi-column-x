import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { act, renderHook } from "@testing-library/react";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { waitForDesktopLogin } from "./accountWindowFlows";
import { useAccountAddition } from "./useAccountAddition";
import { useAccountRemoval } from "./useAccountRemoval";
import type { PendingAccountName } from "./useAccounts";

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

describe("追加中の保存先の削除予定への登録", () => {
  function addition() {
    const added: unknown[] = [];
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === IPC_COMMANDS.OPEN_ADD_ACCOUNT_WINDOW
        ? JSON.stringify({
            accountId: "acc-new",
            dataDirectory: "/data/acc-new",
            windowLabel: "add-account",
          })
        : undefined,
    );
    const hook = renderHook(() => {
      const [pending, setPending] = useState<PendingAccountName | null>(null);
      const isAddingRef = useRef(false);
      return useAccountAddition({
        isAddingRef,
        isMobile: true,
        pendingAccountName: pending,
        setPendingAccountName: setPending,
        addAccount: (account) => added.push(account),
      });
    });
    return { result: hook.result, added };
  }

  it("名前を決める前から削除予定に載る（途中でアプリを閉じても回収できる）", async () => {
    const t = addition();

    await act(() => t.result.current.startAddAccount());

    expect(pendingNow()).toEqual(["/data/acc-new"]);
  });

  it("アカウントを登録したら削除予定から外す", async () => {
    const t = addition();
    await act(() => t.result.current.startAddAccount());

    await act(() => t.result.current.submitAccountName("A"));

    expect(t.added).toHaveLength(1);
    expect(pendingNow()).toEqual([]);
  });

  it("キャンセルして削除できたら削除予定から外す", async () => {
    const t = addition();
    await act(() => t.result.current.startAddAccount());

    await act(async () => {
      t.result.current.cancelAccountName();
      await flush();
    });

    expect(pendingNow()).toEqual([]);
  });

  it("追加中の保存先は削除予定の再実行で消さず、予定に残す", async () => {
    const t = addition();
    await act(() => t.result.current.startAddAccount());
    const removal = renderHook(() =>
      useAccountRemoval({
        accounts: [],
        columns: [],
        pendingRemoval: null,
        setPendingRemoval: () => {},
        setAccountNotice: () => {},
        removeAccount: () => {},
        removeColumnsByAccount: () => {},
        addPendingDataDirectoryDeletion: () => {},
        setPendingDataDirectoryDeletions:
          useAppStore.getState().setPendingDataDirectoryDeletions,
      }),
    ).result;

    const { remaining } =
      await removal.current.retryPendingDataDirectoryDeletions();

    expect(mockInvoke).not.toHaveBeenCalledWith(
      IPC_COMMANDS.DELETE_ACCOUNT_DATA,
      { dataDirectory: "/data/acc-new" },
    );
    expect(pendingNow()).toEqual(["/data/acc-new"]);
    expect(remaining).toBe(0);
    // 追加を終えて、次のテストに「追加中」の記録を持ち越さない
    await act(() => t.result.current.submitAccountName("A"));
  });
});
