// 削除に成功しても、終了処理中の WebView がフォルダを作り直しうる環境（Linux）の削除予定の扱い
import { invoke } from "@tauri-apps/api/core";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS, type Account } from "@/types";
import {
  beginAddingDataDirectory,
  deleteUnusedDataDirectory,
} from "./accountWindowFlows";
import { useAccounts } from "./useAccounts";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const LEFTOVER = "/app/accounts/account-leftover";
const RELEASED = "/app/accounts/account-released";

const account: Account = {
  id: "acc-1",
  label: "A",
  dataDirectory: RELEASED,
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const pending = () =>
  useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;

/** 削除の結果（作り直されうるか、例外）。フォルダごとに変えられる */
type DeleteResult = (dataDirectory: string) => boolean | Error;

/** 設定を読み込んで起動した状態にする */
async function launch(
  {
    accounts = [],
    leftovers = [],
  }: { accounts?: Account[]; leftovers?: string[] },
  deleteResult: DeleteResult,
) {
  mockInvoke.mockImplementation(async (cmd, args) => {
    if (cmd === IPC_COMMANDS.LOAD_SETTINGS) {
      return {
        settings: {
          accounts,
          columns: [],
          globalSettings: {
            ...DEFAULT_GLOBAL_SETTINGS,
            pendingDataDirectoryDeletions: leftovers,
          },
        },
        loadFailed: false,
        backupPath: null,
      };
    }
    if (cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA) {
      const result = deleteResult(
        (args as { dataDirectory: string }).dataDirectory,
      );
      if (result instanceof Error) throw result;
      return result;
    }
    return undefined;
  });
  await useAppStore.getState().loadSettings();
}

async function retry() {
  const { result } = renderHook(() => useAccounts());
  let outcome = { remaining: -1 };
  await act(async () => {
    outcome = await result.current.retryPendingDataDirectoryDeletions();
  });
  return outcome;
}

describe("削除したフォルダが作り直されうるとき", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ isMobile: false, restoreInProgress: false });
  });

  it("追加を取りやめた保存先は、削除できても削除予定に残る", async () => {
    await launch({}, () => true);
    beginAddingDataDirectory(RELEASED);

    await deleteUnusedDataDirectory(RELEASED, "test");

    expect(pending()).toEqual([RELEASED]);
  });

  it("アカウントを削除すると、保存先を削除できても削除予定に載り、失敗の通知は出ない", async () => {
    await launch({ accounts: [account] }, () => true);
    const { result } = renderHook(() => useAccounts());

    act(() => result.current.removeAccount("acc-1"));
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(useAppStore.getState().accounts).toEqual([]);
    expect(pending()).toEqual([RELEASED]);
    expect(result.current.accountNotice).toBeNull();
  });

  it("再実行で消せたとき、前回の起動の残りだけが予定から外れ、この起動で手放した分は残り件数に数えない", async () => {
    await launch({ leftovers: [LEFTOVER] }, () => true);
    useAppStore.getState().addPendingDataDirectoryDeletion(RELEASED);

    const outcome = await retry();

    expect(pending()).toEqual([RELEASED]);
    expect(outcome).toEqual({ remaining: 0 });
  });

  it("削除に失敗した後に同じ起動の再実行で消せても、次の起動まで予定に残る", async () => {
    let locked = true;
    await launch({}, () => (locked ? new Error("not empty") : true));
    beginAddingDataDirectory(RELEASED);
    await deleteUnusedDataDirectory(RELEASED, "test");
    locked = false;

    await retry();

    expect(pending()).toEqual([RELEASED]);
  });

  it("再実行の途中で手放したフォルダも予定に残る", async () => {
    let releaseFirst: () => void = () => {};
    const firstDelete = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    await launch({ leftovers: [LEFTOVER] }, () => true);
    const reply = mockInvoke.getMockImplementation();
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (
        cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA &&
        (args as { dataDirectory: string }).dataDirectory === LEFTOVER
      ) {
        await firstDelete;
      }
      return reply?.(cmd, args);
    });
    beginAddingDataDirectory(RELEASED);
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      const retrying = result.current.retryPendingDataDirectoryDeletions();
      await deleteUnusedDataDirectory(RELEASED, "test");
      releaseFirst();
      await retrying;
    });

    expect(pending()).toEqual([RELEASED]);
  });

  it("前回の残りを消した後に同じフォルダが再び使われて手放されたら、次の起動まで予定に残る", async () => {
    // 外部サイトのカラムは、プリセットの読み込みで同じフォルダのまま復活しうる
    await launch({ leftovers: [LEFTOVER] }, () => true);
    await retry();
    expect(pending()).toEqual([]);
    useAppStore.getState().addPendingDataDirectoryDeletion(LEFTOVER);

    await retry();

    expect(pending()).toEqual([LEFTOVER]);
  });

  it("前回の残りを消せなかったら、消せるまで前回の残りとして扱う", async () => {
    let locked = true;
    await launch({ leftovers: [LEFTOVER] }, () =>
      locked ? new Error("locked") : true,
    );
    expect(await retry()).toEqual({ remaining: 1 });
    locked = false;

    await retry();

    expect(pending()).toEqual([]);
  });

  it("予定に紛れ込んだ使用中のフォルダは前回の残りとみなさず、手放した後は次の起動まで残す", async () => {
    await launch({ accounts: [account], leftovers: [RELEASED] }, () => true);
    const { result } = renderHook(() => useAccounts());
    act(() => result.current.removeAccount("acc-1"));
    await act(async () => {
      await result.current.confirmRemoval();
    });

    await retry();

    expect(pending()).toEqual([RELEASED]);
  });
});

describe("削除したフォルダが作り直されないとき", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ isMobile: false, restoreInProgress: false });
  });

  it("追加を取りやめた保存先は、削除できたら予定から外れる", async () => {
    await launch({}, () => false);
    beginAddingDataDirectory(RELEASED);

    await deleteUnusedDataDirectory(RELEASED, "test");

    expect(pending()).toEqual([]);
  });

  it("削除に失敗した後、同じ起動の再実行で消せたら予定から外れる", async () => {
    let locked = true;
    await launch({}, () => (locked ? new Error("locked") : false));
    beginAddingDataDirectory(RELEASED);
    await deleteUnusedDataDirectory(RELEASED, "test");
    expect(pending()).toEqual([RELEASED]);
    locked = false;

    expect(await retry()).toEqual({ remaining: 0 });

    expect(pending()).toEqual([]);
  });
});
