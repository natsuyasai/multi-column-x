import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { useAppStore } from "../store/useAppStore";
import { useAccountRemoval } from "./useAccountRemoval";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAccount(id: string, dataDirectory: string) {
  return {
    id,
    label: id,
    dataDirectory,
    color: "#000000",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function setup(
  pending: string[],
  accountList = [] as ReturnType<typeof makeAccount>[],
) {
  useAppStore.setState({
    accounts: accountList,
    columns: [],
    globalSettings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      pendingDataDirectoryDeletions: pending,
    },
  });
  const store = useAppStore.getState();
  const { result } = renderHook(() =>
    useAccountRemoval({
      accounts: store.accounts,
      columns: store.columns,
      pendingRemoval: null,
      setPendingRemoval: () => {},
      setAccountNotice: () => {},
      removeAccount: store.removeAccount,
      removeColumnsByAccount: store.removeColumnsByAccount,
      addPendingDataDirectoryDeletion: store.addPendingDataDirectoryDeletion,
      setPendingDataDirectoryDeletions: store.setPendingDataDirectoryDeletions,
    }),
  );
  return result;
}

function pendingNow() {
  return useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
}

describe("retryPendingDataDirectoryDeletions 実行中に追加された削除予定", () => {
  const del = { current: deferred<void>() };

  beforeEach(() => {
    mockInvoke.mockReset();
    del.current = deferred<void>();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA) return del.current.promise;
      return undefined;
    });
  });

  it("再実行中に追加された削除予定は再実行の終わりにも残る", async () => {
    const result = setup(["/data/old"]);
    const retry = result.current.retryPendingDataDirectoryDeletions();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        IPC_COMMANDS.DELETE_ACCOUNT_DATA,
        { dataDirectory: "/data/old" },
      ),
    );
    useAppStore
      .getState()
      .addPendingDataDirectoryDeletion("/app/external_columns/column-x");
    del.current.resolve();
    const { remaining } = await retry;
    expect(pendingNow()).toEqual(["/app/external_columns/column-x"]);
    expect(remaining).toBe(0);
  });

  it("再実行中に追加された削除予定と、再実行で失敗した削除予定の両方が残る", async () => {
    const result = setup(["/data/old"]);
    const retry = result.current.retryPendingDataDirectoryDeletions();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        IPC_COMMANDS.DELETE_ACCOUNT_DATA,
        { dataDirectory: "/data/old" },
      ),
    );
    useAppStore
      .getState()
      .addPendingDataDirectoryDeletion("/data/accounts/acc-x");
    del.current.reject(new Error("失敗"));
    const { remaining } = await retry;
    expect(pendingNow()).toEqual(["/data/old", "/data/accounts/acc-x"]);
    expect(remaining).toBe(1);
  });

  it("使用中ガードで外したフォルダは、再実行中に追加された削除予定があっても一覧から外れる", async () => {
    const result = setup(
      ["/data/acc-2", "/data/old"],
      [makeAccount("acc-2", "/data/acc-2")],
    );
    const retry = result.current.retryPendingDataDirectoryDeletions();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        IPC_COMMANDS.DELETE_ACCOUNT_DATA,
        { dataDirectory: "/data/old" },
      ),
    );
    useAppStore
      .getState()
      .addPendingDataDirectoryDeletion("/app/external_columns/column-x");
    del.current.resolve();
    await retry;
    expect(mockInvoke).not.toHaveBeenCalledWith(
      IPC_COMMANDS.DELETE_ACCOUNT_DATA,
      { dataDirectory: "/data/acc-2" },
    );
    expect(pendingNow()).toEqual(["/app/external_columns/column-x"]);
  });

  it("前の削除を待つ間に使用中になったフォルダは削除しない", async () => {
    const result = setup(["/data/old", "/app/external_columns/column-x"]);
    const retry = result.current.retryPendingDataDirectoryDeletions();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        IPC_COMMANDS.DELETE_ACCOUNT_DATA,
        { dataDirectory: "/data/old" },
      ),
    );
    useAppStore.setState({
      columns: [
        {
          id: "x",
          accountId: "x",
          pageType: "external",
          width: 350,
          order: 0,
          gridRow: 1,
          gridCol: 1,
          heightMode: "auto",
          settings: DEFAULT_COLUMN_SETTINGS,
        },
      ],
    });
    del.current.resolve();
    await retry;

    expect(mockInvoke).not.toHaveBeenCalledWith(
      IPC_COMMANDS.DELETE_ACCOUNT_DATA,
      { dataDirectory: "/app/external_columns/column-x" },
    );
    expect(pendingNow()).toEqual([]);
  });
});
