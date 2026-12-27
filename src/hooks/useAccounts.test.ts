import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import i18n from "@/i18n";
import { containsJapanese } from "@/test-utils/japanese";
import { IPC_EVENTS } from "../constants/ipc";
import { useAppStore } from "../store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS } from "../types";
import type { Column } from "../types";
import { isAddingDataDirectory } from "./accountWindowFlows";
import { useAccounts } from "./useAccounts";

function makeColumn(overrides: Partial<Column> & Pick<Column, "id">): Column {
  return {
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
    ...overrides,
  };
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockPlatform = vi.hoisted(() => vi.fn(() => "windows"));
vi.mock("@tauri-apps/plugin-os", () => ({ platform: mockPlatform }));

// listen に渡されたコールバックを捕捉して手動発火できるようにする
const listenCallbacks = new Map<
  string,
  (event: { payload: unknown }) => void
>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    (eventName: string, callback: (event: { payload: unknown }) => void) => {
      listenCallbacks.set(eventName, callback);
      return Promise.resolve(() => {
        listenCallbacks.delete(eventName);
      });
    },
  ),
}));

// desktop フロー（reauth/addAccount）がログインウィンドウの close 検出に使う
// once に渡された "tauri://destroyed" コールバックを捕捉し、テストから手動発火できるようにする。
// 捕捉しない他のイベント名（想定上は使われないが将来の拡張に備え）は従来通り no-op を返す。
const destroyedCallbacks = new Map<string, () => void>();

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: {
    getByLabel: vi.fn(async (label: string) => ({
      once: vi.fn(async (eventName: string, callback: () => void) => {
        if (eventName === "tauri://destroyed") {
          destroyedCallbacks.set(label, callback);
        }
        return () => {
          destroyedCallbacks.delete(label);
        };
      }),
    })),
  },
}));

function fireDestroyedEvent(label: string) {
  const callback = destroyedCallbacks.get(label);
  if (!callback)
    throw new Error(`destroyed callback for ${label} is not registered yet`);
  callback();
}

const mockInvoke = vi.mocked(invoke);
const mockListen = vi.mocked(listen);

// listen 登録が非同期(invokeのawait後)に行われるまでマイクロタスクを消化する
async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function fireListenEvent(eventName: string, payload: unknown) {
  const callback = listenCallbacks.get(eventName);
  if (!callback) throw new Error(`listen(${eventName}) is not registered yet`);
  callback({ payload });
}

// 呼び出し側から任意のタイミングで settle できる Promise を作る。
// 「delete_account_data の完了を待ってから startReauth が完了する」ことを
// 検証するため、削除処理の完了タイミングをテストから制御する。
function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const addAccountResult = JSON.stringify({
  accountId: "acc-new",
  dataDirectory: "/data/acc-new",
  windowLabel: "add-account",
});

describe("useAccounts (mobile)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ accounts: [], isMobile: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("open_add_account_window成功でpendingAccountNameがセットされる", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.startAddAccount();
    });

    expect(result.current.pendingAccountName).toMatchObject({
      accountId: "acc-new",
      dataDirectory: "/data/acc-new",
      windowLabel: "add-account",
    });
    expect(useAppStore.getState().accounts).toHaveLength(0);
  });

  it("submitAccountNameでアカウントがstoreに追加されclose_windowが呼ばれる", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.startAddAccount();
    });
    await act(async () => {
      await result.current.submitAccountName("テスト垢");
    });

    const accounts = useAppStore.getState().accounts;
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      id: "acc-new",
      label: "テスト垢",
      dataDirectory: "/data/acc-new",
    });
    expect(mockInvoke).toHaveBeenCalledWith("close_window", {
      label: "add-account",
    });
    expect(result.current.pendingAccountName).toBeNull();
  });

  it("cancelAccountNameを呼ぶとアカウントを追加せずclose_window後にdelete_account_dataが呼ばれる", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.startAddAccount();
    });
    act(() => {
      result.current.cancelAccountName();
    });
    await flushMicrotasks();

    expect(useAppStore.getState().accounts).toHaveLength(0);
    expect(result.current.pendingAccountName).toBeNull();
    const calls = mockInvoke.mock.calls.map((c) => c[0]);
    const closeIdx = calls.indexOf("close_window");
    const deleteIdx = calls.indexOf("delete_account_data");
    expect(closeIdx).toBeGreaterThanOrEqual(0);
    expect(deleteIdx).toBeGreaterThan(closeIdx);
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: "/data/acc-new",
    });
  });

  it("open_add_account_windowがreject（キャンセル）の場合アカウントは追加されない", async () => {
    mockInvoke.mockRejectedValue(new Error("cancelled"));
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.startAddAccount();
    });

    expect(useAppStore.getState().accounts).toHaveLength(0);
    expect(result.current.pendingAccountName).toBeNull();
  });

  it("追加処理中の再呼び出しは何もしない（連打防止）", async () => {
    let resolveOpen: (v: string) => void = () => {};
    mockInvoke.mockImplementation((cmd) =>
      cmd === "open_add_account_window"
        ? new Promise<string>((resolve) => {
            resolveOpen = resolve;
          })
        : Promise.resolve(undefined),
    );
    const { result } = renderHook(() => useAccounts());

    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current.startAddAccount();
      // 1回目が完了する前の再呼び出し
      await result.current.startAddAccount();
    });

    const openCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "open_add_account_window",
    );
    expect(openCalls).toHaveLength(1);

    await act(async () => {
      resolveOpen(addAccountResult);
      await first;
    });
    expect(result.current.pendingAccountName).not.toBeNull();

    await act(async () => {
      await result.current.submitAccountName("テスト垢");
    });
    expect(useAppStore.getState().accounts).toHaveLength(1);
  });

  it("アカウント名入力待ち中はstartAddAccountを再呼び出ししても何もしない", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.startAddAccount();
    });
    await act(async () => {
      await result.current.startAddAccount();
    });

    const openCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "open_add_account_window",
    );
    expect(openCalls).toHaveLength(1);
  });

  it("removeAccountを呼ぶとpendingRemovalに削除対象がセットされる（即座には削除しない）", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Test",
          dataDirectory: "/data/acc-1",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      isMobile: true,
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });

    expect(result.current.pendingRemoval).toMatchObject({
      id: "acc-1",
      label: "Test",
      dataDirectory: "/data/acc-1",
    });
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(useAppStore.getState().accounts).toHaveLength(1);
  });

  it("cancelRemovalを呼ぶとdelete_account_dataを呼ばずpendingRemovalが解除される", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Test",
          dataDirectory: "/data/acc-1",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      isMobile: true,
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    act(() => {
      result.current.cancelRemoval();
    });

    expect(result.current.pendingRemoval).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(useAppStore.getState().accounts).toHaveLength(1);
  });

  it("confirmRemovalを呼ぶとdelete_account_dataを呼びstoreから削除する", async () => {
    mockInvoke.mockResolvedValue(undefined);
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Test",
          dataDirectory: "/data/acc-1",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      isMobile: true,
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: "/data/acc-1",
    });
    expect(useAppStore.getState().accounts).toHaveLength(0);
    expect(result.current.pendingRemoval).toBeNull();
  });
});

describe("useAccounts (desktop addAccount)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ accounts: [], isMobile: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ログイン前にログインウィンドウを閉じると作られた保存先が削除される", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    let startPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      startPromise = result.current.startAddAccount();
      await flushMicrotasks();
      fireDestroyedEvent("add-account");
      await startPromise;
    });

    expect(result.current.pendingAccountName).toBeNull();
    expect(useAppStore.getState().accounts).toHaveLength(0);
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: "/data/acc-new",
    });
  });

  it("ログイン完了後は同じログインウィンドウが閉じられても保存先を削除しない", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    let startPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      startPromise = result.current.startAddAccount();
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_LOGIN_COMPLETE, { xUserId: null });
      await startPromise;
    });

    expect(result.current.pendingAccountName).toMatchObject({
      accountId: "acc-new",
      dataDirectory: "/data/acc-new",
      windowLabel: "add-account",
    });
    // ログイン完了後は destroyed リスナーを解除済みのため、その後ウィンドウが
    // 閉じられてもコールバックは登録されていない（二重削除・確定済みディレクトリの
    // 誤削除防止の固定）。
    expect(() => fireDestroyedEvent("add-account")).toThrow();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
  });
});

const ACCOUNT_DATA_DELETE_FAILED_MESSAGE =
  "アカウントのデータフォルダを削除できませんでした。アプリ設定の「データフォルダの削除を再実行」から後で削除できます。";

describe("useAccounts confirmRemoval（カラム削除・削除保留の記録）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setupAccountsAndColumns() {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "A",
          dataDirectory: "/data/acc-1",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "B",
          dataDirectory: "/data/acc-2",
          color: "#e0245e",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-a1", accountId: "acc-1" }),
        makeColumn({ id: "col-a2", accountId: "acc-1" }),
        makeColumn({ id: "col-b1", accountId: "acc-2" }),
        makeColumn({
          id: "col-external",
          accountId: "col-external",
          pageType: "external",
        }),
      ],
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
      isMobile: false,
    });
  }

  it("アカウントを削除するとそのアカウントのカラムも削除され、他アカウントと外部カラムは残る", async () => {
    setupAccountsAndColumns();
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(mockInvoke).toHaveBeenCalledWith("remove_column_webview", {
      columnId: "col-a1",
    });
    expect(mockInvoke).toHaveBeenCalledWith("remove_column_webview", {
      columnId: "col-a2",
    });
    expect(mockInvoke).not.toHaveBeenCalledWith("remove_column_webview", {
      columnId: "col-b1",
    });
    expect(mockInvoke).not.toHaveBeenCalledWith("remove_column_webview", {
      columnId: "col-external",
    });

    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-b1",
      "col-external",
    ]);
    expect(useAppStore.getState().accounts.map((a) => a.id)).toEqual(["acc-2"]);
  });

  it("保存先の削除はカラムの表示を破棄した後に行われる", async () => {
    setupAccountsAndColumns();
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    const callsWithOrder = mockInvoke.mock.calls.map((call, i) => ({
      cmd: call[0],
      order: mockInvoke.mock.invocationCallOrder[i],
    }));
    const removeWebviewOrders = callsWithOrder
      .filter((c) => c.cmd === "remove_column_webview")
      .map((c) => c.order);
    const deleteDataOrder = callsWithOrder.find(
      (c) => c.cmd === "delete_account_data",
    )?.order;

    expect(removeWebviewOrders).toHaveLength(2);
    expect(deleteDataOrder).toBeDefined();
    for (const order of removeWebviewOrders) {
      expect(order).toBeLessThan(deleteDataOrder as number);
    }
  });

  it("保存先の削除に失敗したときは通知され再実行対象として記録され、アカウントとカラムは削除される", async () => {
    setupAccountsAndColumns();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "delete_account_data") {
        throw new Error("locked");
      }
      return undefined;
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(useAppStore.getState().accounts.map((a) => a.id)).toEqual(["acc-2"]);
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-b1",
      "col-external",
    ]);
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual(["/data/acc-1"]);
    expect(result.current.accountNotice).toEqual({
      title: "アカウントの削除",
      message: ACCOUNT_DATA_DELETE_FAILED_MESSAGE,
    });
  });

  it("データフォルダの削除に失敗したときはアカウントの削除として通知される", async () => {
    setupAccountsAndColumns();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "delete_account_data") {
        throw new Error("locked");
      }
      return undefined;
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(result.current.accountNotice?.title).toBe("アカウントの削除");
  });

  it("Linux で保存先の削除に失敗したときは、設定画面ではなく次の起動での自動削除を案内する", async () => {
    // Linux の設定画面は、この起動で手放したフォルダを再実行の対象に出さない
    mockPlatform.mockReturnValue("linux");
    setupAccountsAndColumns();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });
    mockPlatform.mockReturnValue("windows");

    expect(result.current.accountNotice?.message).toBe(
      "アカウントのデータフォルダを削除できませんでした。次にアプリを起動したときに、自動でもう一度削除します。",
    );
  });

  it("保存先の削除に成功したときは通知されず再実行対象に記録されない", async () => {
    setupAccountsAndColumns();
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
    expect(result.current.accountNotice).toBeNull();
  });
});

describe("useAccounts retryPendingDataDirectoryDeletions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      accounts: [
        {
          id: "acc-2",
          label: "B",
          dataDirectory: "/data/acc-2",
          color: "#e0245e",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
      isMobile: false,
    });
  });

  it("2件中1件成功した場合、成功分は再実行対象から外れ失敗分だけが残り残数が返る", async () => {
    useAppStore.setState({
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: ["/data/ok", "/data/ng"],
      },
    });
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "delete_account_data") {
        const dir = (args as { dataDirectory: string }).dataDirectory;
        if (dir === "/data/ng") throw new Error("locked");
        return undefined;
      }
      return undefined;
    });
    const { result } = renderHook(() => useAccounts());

    let retryResult: { remaining: number } = { remaining: -1 };
    await act(async () => {
      retryResult = await result.current.retryPendingDataDirectoryDeletions();
    });

    expect(retryResult).toEqual({ remaining: 1 });
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual(["/data/ng"]);
  });

  it("全件成功した場合は再実行対象が空になり残数0が返る", async () => {
    useAppStore.setState({
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: ["/data/ok1", "/data/ok2"],
      },
    });
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    let retryResult: { remaining: number } = { remaining: -1 };
    await act(async () => {
      retryResult = await result.current.retryPendingDataDirectoryDeletions();
    });

    expect(retryResult).toEqual({ remaining: 0 });
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
  });

  it("再実行対象が現在登録中のアカウントのdataDirectoryと一致する場合は削除せず対象から外す", async () => {
    useAppStore.setState({
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        // acc-2 (登録中) の dataDirectory と一致するパスが誤って残っているケース
        pendingDataDirectoryDeletions: ["/data/acc-2"],
      },
    });
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.retryPendingDataDirectoryDeletions();
    });

    expect(mockInvoke).not.toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: "/data/acc-2",
    });
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
  });

  it("再実行対象が現存する外部カラムのフォルダと一致する場合は削除せず対象から外す", async () => {
    useAppStore.setState({
      columns: [
        makeColumn({
          id: "col-live",
          pageType: "external",
          accountId: "col-live",
        }),
      ],
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [
          "/data/external_columns/column-col-live",
        ],
      },
    });
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    await act(async () => {
      await result.current.retryPendingDataDirectoryDeletions();
    });

    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
  });

  it("再実行対象が無い場合は何も削除せず残数0が返る", async () => {
    mockInvoke.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts());

    let retryResult: { remaining: number } = { remaining: -1 };
    await act(async () => {
      retryResult = await result.current.retryPendingDataDirectoryDeletions();
    });

    expect(retryResult).toEqual({ remaining: 0 });
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
  });
});

const OLD_DATA_DIRECTORY = "/data/acc-1";
const NEW_DATA_DIRECTORY = "/data/accounts/account-new";

const reauthWindowResult = JSON.stringify({
  accountId: "acc-1",
  windowLabel: "reauth-acc-1",
  newDataDirectory: NEW_DATA_DIRECTORY,
});

function makeReauthAccount(xUserId?: string) {
  return {
    id: "acc-1",
    label: "Test",
    dataDirectory: OLD_DATA_DIRECTORY,
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
    ...(xUserId !== undefined ? { xUserId } : {}),
  };
}

describe("useAccounts (desktop reauth)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("一致(match)の場合、xUserIdとdataDirectoryが更新されウィンドウが閉じられ旧dirが削除されreloadAllWebviewsが呼ばれる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      NEW_DATA_DIRECTORY,
    );
    expect(mockInvoke).toHaveBeenCalledWith("close_window", {
      label: "reauth-acc-1",
    });
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: OLD_DATA_DIRECTORY,
    });
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(result.current.accountNotice).toBeNull();
    expect(mockListen).toHaveBeenCalledWith(
      IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE,
      expect.any(Function),
    );
  });

  it("一致(match)の場合、旧保存先の削除はreloadAllWebviewsの後に行われる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    const deleteOldDirCallIndex = mockInvoke.mock.calls.findIndex(
      (call) =>
        call[0] === "delete_account_data" &&
        (call[1] as { dataDirectory: string }).dataDirectory ===
          OLD_DATA_DIRECTORY,
    );
    const deleteOldDirOrder =
      mockInvoke.mock.invocationCallOrder[deleteOldDirCallIndex];
    const reloadOrder = mockReload.mock.invocationCallOrder[0];

    expect(deleteOldDirCallIndex).toBeGreaterThanOrEqual(0);
    expect(reloadOrder).toBeLessThan(deleteOldDirOrder);
  });

  it("再認証完了時の新しい保存先は再認証の開始結果から採用する", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    const dataDirectoryFromStartResult = "/data/accounts/from-start-result";
    const dataDirectoryFromEventPayload = "/data/accounts/from-event-payload";
    const startResult = JSON.stringify({
      accountId: "acc-1",
      windowLabel: "reauth-acc-1",
      newDataDirectory: dataDirectoryFromStartResult,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? startResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: dataDirectoryFromEventPayload,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      dataDirectoryFromStartResult,
    );
  });

  it("初回(skip)の場合、xUserIdとdataDirectoryが記録され旧dirが削除されreloadAllWebviewsが呼ばれスキップ通知がセットされる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount()],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      NEW_DATA_DIRECTORY,
    );
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: OLD_DATA_DIRECTORY,
    });
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message:
        "初回の再認証のため同一性の照合をスキップし、アカウント識別子を記録しました",
    });
  });

  it("不一致(mismatch)の場合、xUserIdとdataDirectoryは据え置かれ新dirが削除されreloadAllWebviewsも呼ばれず警告がセットされる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "999",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      OLD_DATA_DIRECTORY,
    );
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith("close_window", {
      label: "reauth-acc-1",
    });
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: NEW_DATA_DIRECTORY,
    });
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message:
        "登録済みと異なるアカウントでログインされたため、セッションを更新しませんでした",
    });
  });

  it("識別子取得失敗の場合、更新もリロードもされず新dirが削除され失敗通知がセットされる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: null,
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      OLD_DATA_DIRECTORY,
    );
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith("close_window", {
      label: "reauth-acc-1",
    });
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: NEW_DATA_DIRECTORY,
    });
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message: "再認証に失敗しました（アカウント識別子を取得できませんでした）",
    });
  });

  it("dismissAccountNoticeを呼ぶとaccountNoticeがnullに戻る", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "999",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });
    expect(result.current.accountNotice).not.toBeNull();

    act(() => {
      result.current.dismissAccountNotice();
    });

    expect(result.current.accountNotice).toBeNull();
  });

  it("reloadAllWebviewsを渡さずuseAccounts()で呼んでもmatch時にエラーにならない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(result.current.accountNotice).toBeNull();
  });

  it("対象外accountIdのイベントは無視される", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "other-account",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      // 対象外イベントでは resolve されないため、一致イベントを追加で発火して完了させる
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it("キャンセル(tauri://destroyed)の場合、新dirが削除され通知なし・更新なし", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireDestroyedEvent("reauth-acc-1");
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      OLD_DATA_DIRECTORY,
    );
    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: NEW_DATA_DIRECTORY,
    });
    expect(mockReload).not.toHaveBeenCalled();
    expect(result.current.accountNotice).toBeNull();
  });

  it("再認証が失敗したとき新しい保存先の削除に失敗すると削除保留リストに記録され、失敗通知のみが表示される", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: null,
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message: "再認証に失敗しました（アカウント識別子を取得できませんでした）",
    });
  });

  it("別アカウントでログインしたとき新しい保存先の削除に失敗すると削除保留リストに記録され、不一致通知のみが表示される", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "999",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message:
        "登録済みと異なるアカウントでログインされたため、セッションを更新しませんでした",
    });
  });

  it("再認証をキャンセルしたとき新しい保存先の削除に失敗すると削除保留リストに記録され、通知は表示されない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireDestroyedEvent("reauth-acc-1");
      await reauthPromise;
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
    expect(result.current.accountNotice).toBeNull();
  });

  it("再認証が成功したとき旧保存先の削除に失敗すると削除保留リストに記録され、アカウントは新しい保存先に更新され通知は表示されない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      NEW_DATA_DIRECTORY,
    );
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([OLD_DATA_DIRECTORY]);
    expect(result.current.accountNotice).toBeNull();
  });

  it("再認証後の旧保存先が作り直されうるときは、削除できても削除保留リストに記録され通知は表示されない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return true;
      return undefined;
    });
    const { result } = renderHook(() =>
      useAccounts(vi.fn().mockResolvedValue(undefined)),
    );

    await act(async () => {
      const reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([OLD_DATA_DIRECTORY]);
    expect(result.current.accountNotice).toBeNull();
  });

  it("再認証後の保存先の削除に成功したとき削除保留リストには何も追加されない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
  });

  it("再認証が失敗したとき保存先の削除が終わるまで再認証処理は完了せず、完了時には削除保留リストに記録されている", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    const deleteDeferred = createDeferred<void>();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return deleteDeferred.promise;
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    let done = false;
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      reauthPromise
        .then(() => {
          done = true;
        })
        .catch(() => {});
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: null,
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await flushMicrotasks();
    });

    // 削除がまだ完了していない間は startReauth も完了していない
    expect(done).toBe(false);

    await act(async () => {
      deleteDeferred.reject(new Error("locked"));
      await reauthPromise;
    });

    expect(done).toBe(true);
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
  });

  it("別アカウントでログインしたとき保存先の削除が終わるまで再認証処理は完了せず、完了時には削除保留リストに記録されている", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    const deleteDeferred = createDeferred<void>();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return deleteDeferred.promise;
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    let done = false;
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      reauthPromise
        .then(() => {
          done = true;
        })
        .catch(() => {});
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "999",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await flushMicrotasks();
    });

    // 削除がまだ完了していない間は startReauth も完了していない
    expect(done).toBe(false);

    await act(async () => {
      deleteDeferred.reject(new Error("locked"));
      await reauthPromise;
    });

    expect(done).toBe(true);
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
  });

  it("再認証が成功したとき旧保存先の削除が終わるまで再認証処理は完了せず、完了時には削除保留リストに記録されている", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    const deleteDeferred = createDeferred<void>();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return deleteDeferred.promise;
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    let done = false;
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      reauthPromise
        .then(() => {
          done = true;
        })
        .catch(() => {});
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await flushMicrotasks();
    });

    // 削除がまだ完了していない間は startReauth も完了していない
    expect(done).toBe(false);

    await act(async () => {
      deleteDeferred.reject(new Error("locked"));
      await reauthPromise;
    });

    expect(done).toBe(true);
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      NEW_DATA_DIRECTORY,
    );
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([OLD_DATA_DIRECTORY]);
  });

  it("再認証をキャンセルしたとき保存先の削除が終わるまで再認証処理は完了せず、完了時には削除保留リストに記録されている", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
    const deleteDeferred = createDeferred<void>();
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return deleteDeferred.promise;
      return undefined;
    });
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let reauthPromise: Promise<void> = Promise.resolve();
    let done = false;
    await act(async () => {
      reauthPromise = result.current.startReauth("acc-1");
      reauthPromise
        .then(() => {
          done = true;
        })
        .catch(() => {});
      await flushMicrotasks();
      fireDestroyedEvent("reauth-acc-1");
      await flushMicrotasks();
    });

    // 削除がまだ完了していない間は startReauth も完了していない
    expect(done).toBe(false);

    await act(async () => {
      deleteDeferred.reject(new Error("locked"));
      await reauthPromise;
    });

    expect(done).toBe(true);
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([NEW_DATA_DIRECTORY]);
  });

  it("再認証の処理中に同じアカウントの再認証を開始しても再認証ウィンドウは1回しか開かれない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    let firstReauthPromise: Promise<void> = Promise.resolve();
    let secondReauthPromise: Promise<void> = Promise.resolve();
    await act(async () => {
      firstReauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      secondReauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await firstReauthPromise;
      await secondReauthPromise;
    });

    expect(
      mockInvoke.mock.calls.filter(
        (call) => call[0] === "reauth_account_window",
      ),
    ).toHaveLength(1);
  });
});

describe("useAccounts 再認証の保存先と削除予定", () => {
  const pending = () =>
    useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
  const deletedDirs = () =>
    mockInvoke.mock.calls
      .filter(([cmd]) => cmd === "delete_account_data")
      .map(([, args]) => (args as { dataDirectory: string }).dataDirectory);
  /** Linux と同じく、消せても作り直されうる（true）か */
  let mayReappear: boolean;

  beforeEach(() => {
    vi.clearAllMocks();
    mayReappear = false;
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "reauth_account_window") return reauthWindowResult;
      if (cmd === "delete_account_data") return mayReappear;
      return undefined;
    });
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      columns: [],
      isMobile: false,
      settingsSaveBlocked: false,
      settingsSaveFailed: false,
      settingsLoadNotice: null,
      restoreInProgress: false,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        pendingDataDirectoryDeletions: [],
      },
    });
  });

  /** 再認証の画面を開いたところまで進める。戻り値で完了を待つ */
  async function openReauth(reload?: () => Promise<void>) {
    const { result } = renderHook(() => useAccounts(reload));
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.startReauth("acc-1");
      await flushMicrotasks();
    });
    return { result, done };
  }

  const completeLogin = () =>
    fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
      accountId: "acc-1",
      xUserId: "123",
    });

  it("ログイン画面を開いている間、新しい保存先は削除予定に載り、再実行では消えない", async () => {
    const { result, done } = await openReauth();
    expect(pending()).toEqual([NEW_DATA_DIRECTORY]);
    expect(isAddingDataDirectory(NEW_DATA_DIRECTORY)).toBe(true);

    await act(async () => {
      await result.current.retryPendingDataDirectoryDeletions();
    });
    expect(deletedDirs()).toEqual([]);
    expect(pending()).toEqual([NEW_DATA_DIRECTORY]);

    await act(async () => {
      fireDestroyedEvent("reauth-acc-1");
      await done;
    });
    expect(deletedDirs()).toEqual([NEW_DATA_DIRECTORY]);
    expect(pending()).toEqual([]);
  });

  it("全カラムを作り直している間、古い保存先は削除予定に載り、再実行では消えない", async () => {
    const reload = createDeferred<void>();
    const { result, done } = await openReauth(() => reload.promise);
    await act(async () => {
      completeLogin();
      await flushMicrotasks();
    });
    expect(pending()).toEqual([OLD_DATA_DIRECTORY]);
    expect(isAddingDataDirectory(OLD_DATA_DIRECTORY)).toBe(true);
    await act(async () => {
      await result.current.retryPendingDataDirectoryDeletions();
    });
    expect(deletedDirs()).toEqual([]);

    await act(async () => {
      reload.resolve();
      await done;
    });
    expect(deletedDirs()).toEqual([OLD_DATA_DIRECTORY]);
    expect(pending()).toEqual([]);
  });

  describe("切り替えた設定を保存できなかったとき", () => {
    /** save_settings の結果を順に決める（尽きたら成功） */
    function failSaves(count: number) {
      const base = mockInvoke.getMockImplementation()!;
      let left = count;
      mockInvoke.mockImplementation(async (cmd, args) => {
        if (cmd === "save_settings" && left-- > 0) throw new Error("disk full");
        return base(cmd, args);
      });
    }

    it("古い保存先を消さず、この起動の再実行でも消さない", async () => {
      const { result, done } = await openReauth(async () => {});
      failSaves(Infinity);
      await act(async () => {
        completeLogin();
        await done;
      });
      await act(async () => {
        await result.current.retryPendingDataDirectoryDeletions();
      });

      expect(deletedDirs()).toEqual([]);
      expect(pending()).toEqual([OLD_DATA_DIRECTORY]);
      expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
        NEW_DATA_DIRECTORY,
      );
    });

    it("保存し直して成功すれば、古い保存先を消す", async () => {
      const reload = createDeferred<void>();
      const { done } = await openReauth(() => reload.promise);
      failSaves(Infinity);
      await act(async () => {
        completeLogin();
        await flushMicrotasks();
      });
      mockInvoke.mockImplementation(async (cmd) =>
        cmd === "delete_account_data" ? false : undefined,
      );
      await act(async () => {
        reload.resolve();
        await done;
      });
      expect(deletedDirs()).toEqual([OLD_DATA_DIRECTORY]);
      expect(pending()).toEqual([]);
    });

    it("バックアップの復元中で保存していないときも、古い保存先を消さない", async () => {
      const { done } = await openReauth(async () => {});
      await act(async () => {
        useAppStore.getState().beginRestore();
        completeLogin();
        await done;
      });
      expect(deletedDirs()).toEqual([]);
      expect(pending()).toEqual([OLD_DATA_DIRECTORY]);
      act(() => useAppStore.getState().finishRestore());
    });
  });

  it("全カラムの作り直しに失敗しても、古い保存先を削除する", async () => {
    const { done } = await openReauth(async () => {
      throw new Error("reload failed");
    });
    await act(async () => {
      completeLogin();
      await done;
    });
    expect(deletedDirs()).toEqual([OLD_DATA_DIRECTORY]);
    expect(isAddingDataDirectory(OLD_DATA_DIRECTORY)).toBe(false);
  });

  it("ログイン画面を開いたままアカウントを削除したら、ログインの完了後に新しい保存先を消す", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    const { result, done } = await openReauth(reload);
    act(() => result.current.removeAccount("acc-1"));
    await act(async () => {
      await result.current.confirmRemoval();
    });
    await act(async () => {
      completeLogin();
      await done;
    });

    expect(mockInvoke).toHaveBeenCalledWith("close_window", {
      label: "reauth-acc-1",
    });
    expect(deletedDirs()).toEqual([OLD_DATA_DIRECTORY, NEW_DATA_DIRECTORY]);
    expect(pending()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    expect(result.current.accountNotice).toBeNull();
  });

  it.each([
    ["消せる環境では消えて予定に残らない", false, []],
    [
      "作り直されうる環境では消したうえで予定に残る",
      true,
      [NEW_DATA_DIRECTORY],
    ],
  ])(
    "削除の確認中に再認証が完了したアカウントの新しい保存先は、%s",
    async (_, reappears, expected) => {
      mayReappear = reappears;
      const { result, done } = await openReauth(async () => {});
      act(() => result.current.removeAccount("acc-1"));
      await act(async () => {
        completeLogin();
        await done;
      });
      await act(async () => {
        await result.current.confirmRemoval();
      });

      expect(useAppStore.getState().accounts).toEqual([]);
      expect(deletedDirs()).toContain(NEW_DATA_DIRECTORY);
      expect(pending().filter((dir) => dir === NEW_DATA_DIRECTORY)).toEqual(
        expected,
      );
    },
  );
});

describe("useAccounts (mobile reauth)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("一致(match)の場合、xUserIdが更新されreloadAllWebviewsが呼ばれるがdataDirectoryは据え置かれる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: true,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window"
        ? JSON.stringify({ accountId: "acc-1", xUserId: "123" })
        : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    await act(async () => {
      await result.current.startReauth("acc-1");
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      OLD_DATA_DIRECTORY,
    );
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(result.current.accountNotice).toBeNull();
  });

  it("初回(skip)の場合、xUserIdが記録されreloadAllWebviewsが呼ばれスキップ通知がセットされるがdataDirectoryは据え置かれる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount()],
      isMobile: true,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window"
        ? JSON.stringify({ accountId: "acc-1", xUserId: "123" })
        : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    await act(async () => {
      await result.current.startReauth("acc-1");
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(useAppStore.getState().accounts[0].dataDirectory).toBe(
      OLD_DATA_DIRECTORY,
    );
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message:
        "初回の再認証のため同一性の照合をスキップし、アカウント識別子を記録しました",
    });
  });

  it("不一致の場合、invokeがaccount-mismatchでrejectされxUserIdは更新されず警告がセットされる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: true,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window"
        ? Promise.reject(new Error("account-mismatch"))
        : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    await act(async () => {
      await result.current.startReauth("acc-1");
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(mockReload).not.toHaveBeenCalled();
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message:
        "登録済みと異なるアカウントでログインされたため、セッションを更新しませんでした",
    });
  });

  it("キャンセルの場合、invokeがcancelledでrejectされ何も起きない", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: true,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window"
        ? Promise.reject(new Error("cancelled"))
        : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    await act(async () => {
      await result.current.startReauth("acc-1");
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(mockReload).not.toHaveBeenCalled();
    expect(result.current.accountNotice).toBeNull();
  });

  it("xUserIdがnullで返る場合、更新もリロードもされず失敗通知がセットされる", async () => {
    useAppStore.setState({
      accounts: [makeReauthAccount("123")],
      isMobile: true,
    });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window"
        ? JSON.stringify({ accountId: "acc-1", xUserId: null })
        : undefined,
    );
    const mockReload = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAccounts(mockReload));

    await act(async () => {
      await result.current.startReauth("acc-1");
    });

    expect(useAppStore.getState().accounts[0].xUserId).toBe("123");
    expect(mockReload).not.toHaveBeenCalled();
    expect(result.current.accountNotice).toEqual({
      title: "再認証",
      message: "再認証に失敗しました（アカウント識別子を取得できませんでした）",
    });
  });
});

describe("useAccounts 表示言語", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await i18n.changeLanguage("ja");
  });

  const addAccountForDefaultName = async () => {
    useAppStore.setState({ accounts: [], isMobile: true });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "open_add_account_window" ? addAccountResult : undefined,
    );
    const { result } = renderHook(() => useAccounts());
    await act(async () => {
      await result.current.startAddAccount();
    });
    return result.current.pendingAccountName;
  };

  it("表示言語が日本語のとき既定のアカウント名は従来どおり「アカウント 1」になる", async () => {
    const pending = await addAccountForDefaultName();

    expect(pending?.defaultValue).toBe("アカウント 1");
  });

  it("表示言語が英語のとき既定のアカウント名は「Account 1」になり日本語を含まない", async () => {
    await i18n.changeLanguage("en");

    const pending = await addAccountForDefaultName();

    expect(pending?.defaultValue).toBe("Account 1");
  });

  it("表示言語が英語のとき再認証のスキップ通知が英語で表示される", async () => {
    await i18n.changeLanguage("en");
    useAppStore.setState({ accounts: [makeReauthAccount()], isMobile: false });
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === "reauth_account_window" ? reauthWindowResult : undefined,
    );
    const { result } = renderHook(() => useAccounts(vi.fn()));

    await act(async () => {
      const reauthPromise = result.current.startReauth("acc-1");
      await flushMicrotasks();
      fireListenEvent(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, {
        accountId: "acc-1",
        xUserId: "123",
        newDataDirectory: NEW_DATA_DIRECTORY,
      });
      await reauthPromise;
    });

    const notice = result.current.accountNotice;
    expect(notice?.title).toBe("Re-authentication");
    expect(notice?.message).toBe(
      "This was the first re-authentication, so the identity check was skipped and the account identifier was recorded.",
    );
    expect(containsJapanese(`${notice?.title}${notice?.message}`)).toBe(false);
  });

  it("表示言語が英語のときアカウントのデータフォルダ削除失敗の通知が英語で表示される", async () => {
    await i18n.changeLanguage("en");
    useAppStore.setState({
      accounts: [makeReauthAccount()],
      columns: [],
      isMobile: false,
    });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "delete_account_data") {
        throw new Error("locked");
      }
      return undefined;
    });
    const { result } = renderHook(() => useAccounts());

    act(() => {
      result.current.removeAccount("acc-1");
    });
    await act(async () => {
      await result.current.confirmRemoval();
    });

    const notice = result.current.accountNotice;
    expect(notice?.title).toBe("Delete account");
    expect(notice?.message).toBe(
      "Could not delete the account's data folder. You can delete it later with “Retry deleting data folders” in the app settings.",
    );
    expect(containsJapanese(`${notice?.title}${notice?.message}`)).toBe(false);
  });
});
