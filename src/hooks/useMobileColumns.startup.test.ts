import { invoke } from "@tauri-apps/api/core";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS, OFFSCREEN, STORAGE_KEYS } from "@/constants/ipc";
import { resetColumnBuildRegistry } from "@/lib/columnBuildRegistry";
import { resetMobileMediaPopupSync } from "@/services/mediaPopup";
import { useAppStore } from "@/store/useAppStore";
import type { Column } from "@/types";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { useMobileColumns } from "./useMobileColumns";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("@/services/externalColumn", () => ({
  isExternalColumn: vi.fn((column: Column) => column.pageType === "external"),
  resolveColumnDataDirectory: vi.fn(async () => "/data/acc-1"),
}));

const mockInvoke = vi.mocked(invoke);

const account1 = {
  id: "acc-1",
  label: "Account1",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const columns: Column[] = [1, 2, 3, 4, 5].map((n) => ({
  id: `col-${n}`,
  accountId: "acc-1",
  pageType: "home" as const,
  homeTabName: "フォロー中",
  width: 350,
  order: n - 1,
  gridRow: 1,
  gridCol: n,
  heightMode: "auto" as const,
  settings: { ...DEFAULT_COLUMN_SETTINGS },
}));

interface Call {
  cmd: string;
  columnId: string;
  x: number;
  at: number;
}

describe("useMobileColumns（起動時の順次作成）", () => {
  let calls: Call[];
  let start: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    resetMobileMediaPopupSync();
    localStorage.clear();
    calls = [];
    start = Date.now();
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW) {
        const a = (args as { args: { column: { id: string }; x: number } })
          .args;
        calls.push({
          cmd,
          columnId: a.column.id,
          x: a.x,
          at: Date.now() - start,
        });
      }
      if (cmd === IPC_COMMANDS.SET_COLUMN_COOKIES) {
        const accountId = (args as { accountId: string }).accountId;
        calls.push({ cmd, columnId: accountId, x: 0, at: Date.now() - start });
      }
      if (cmd === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW) {
        const b = (args as { bounds: { columnId: string; x: number } }).bounds;
        calls.push({
          cmd,
          columnId: b.columnId,
          x: b.x,
          at: Date.now() - start,
        });
      }
      return undefined;
    });
    useAppStore.setState({
      accounts: [account1],
      columns,
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const creates = () =>
    calls.filter((c) => c.cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
  const cookies = () =>
    calls.filter((c) => c.cmd === IPC_COMMANDS.SET_COLUMN_COOKIES);
  const resizes = () =>
    calls.filter((c) => c.cmd === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW);

  function setup(dialogOpen = false) {
    const dialogOpenRef = { current: dialogOpen };
    const recreateRef = { current: null };
    const rendered = renderHook(() =>
      useMobileColumns(dialogOpenRef, recreateRef),
    );
    return { ...rendered, dialogOpenRef };
  }

  /** 復元を始め、指定時間だけ進める。復元の完了を返す */
  async function startRestore(
    result: { current: ReturnType<typeof useMobileColumns> },
    onReady: () => void,
    advanceMs: number,
  ) {
    let restoring: Promise<void> | undefined;
    await act(async () => {
      restoring = result.current.restoreMobileColumns(
        useAppStore.getState().columns,
        useAppStore.getState().accounts,
        onReady,
      );
      await vi.advanceTimersByTimeAsync(advanceMs);
    });
    return { restoring: restoring as Promise<void> };
  }

  it("前回選んでいたタブのカラムが最初に作成され残りはタブの並び順に1秒間隔で作成される", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-3");
    const { result } = setup();

    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });

    expect(creates().map((c) => [c.columnId, c.at])).toEqual([
      ["col-3", 0],
      ["col-1", 1000],
      ["col-2", 2000],
      ["col-4", 3000],
      ["col-5", 4000],
    ]);
  });

  it("起動時は表示されるカラムを作り終えると残りのカラムの作成を待たずに操作できる状態を通知する", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const onReady = vi.fn();
    const { result } = setup();

    const { restoring } = await startRestore(result, onReady, 0);

    // 1 番目のカラムの作成が終わった時点で通知され、選択・表示も確定している
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(result.current.activeColumnId).toBe("col-1");
    expect(creates().map((c) => c.columnId)).toEqual(["col-1"]);
    expect(
      resizes()
        .filter((r) => r.x >= 0)
        .map((r) => r.columnId),
    ).toEqual(["col-1"]);

    // 復元の完了（全カラムの作成後）はまだ先
    let done = false;
    void restoring.then(() => {
      done = true;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3999);
    });
    expect(done).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(done).toBe(true);
    expect(creates()).toHaveLength(5);
  });

  it("起動中にまだ作成していないカラムへ切り替えるとそのカラムをすぐ作成し残りは引き続き1秒間隔で作成する", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const { result } = setup();
    const { restoring } = await startRestore(result, vi.fn(), 500);
    expect(creates().map((c) => c.columnId)).toEqual(["col-1"]);

    // 4 番目のタブへ切り替える（未作成）
    await act(async () => {
      await result.current.selectColumn("col-4");
    });

    expect(creates().map((c) => [c.columnId, c.at])).toEqual([
      ["col-1", 0],
      ["col-4", 500],
    ]);
    // 作成されたあとで表示される（未作成の WebView へ resize を送らない）
    const col4Resize = calls.findIndex(
      (c) =>
        c.cmd === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW &&
        c.columnId === "col-4" &&
        c.x >= 0,
    );
    expect(col4Resize).toBeGreaterThan(
      calls.findIndex(
        (c) =>
          c.cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW &&
          c.columnId === "col-4",
      ),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      await restoring;
    });
    // col-4 は作り直さず、残りはタブの並び順に 1 秒間隔
    expect(creates().map((c) => [c.columnId, c.at])).toEqual([
      ["col-1", 0],
      ["col-4", 500],
      ["col-2", 1000],
      ["col-3", 2000],
      ["col-5", 3000],
    ]);
  });

  it("ダイアログ表示中の起動復元は全カラムを画面外のレイアウトで作成し表示位置へは配置しない", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-3");
    const { result } = setup(true);

    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });

    expect(creates().map((c) => c.columnId)).toEqual([
      "col-3",
      "col-1",
      "col-2",
      "col-4",
      "col-5",
    ]);
    expect(creates().every((c) => c.x === OFFSCREEN.MOBILE_X)).toBe(true);
    expect(resizes().filter((r) => r.x >= 0)).toEqual([]);
  });

  it("表示されるカラムの作成中にダイアログが開いたら作成し終えたカラムを画面外へ退避する", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const { result, dialogOpenRef } = setup();
    const baseImpl = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation(async (cmd, args) => {
      const r = await baseImpl(cmd, args);
      if (cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW) {
        const a = (args as { args: { column: { id: string } } }).args;
        // col-1 の作成要求の処理中にダイアログが開く
        if (a.column.id === "col-1") dialogOpenRef.current = true;
      }
      return r;
    });

    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });

    const col1Create = calls.findIndex(
      (c) =>
        c.cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW && c.columnId === "col-1",
    );
    expect(calls[col1Create].x).toBeGreaterThanOrEqual(0);
    const after = calls
      .slice(col1Create + 1)
      .filter(
        (c) =>
          c.cmd === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW &&
          c.columnId === "col-1",
      );
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((c) => c.x === OFFSCREEN.MOBILE_X)).toBe(true);
  });

  it("表示ペアの配置の途中でダイアログが開いたら残りのカラムは表示位置へ配置しない", async () => {
    useAppStore.setState({
      profileApiSupported: true,
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
      },
    });
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const { result, dialogOpenRef } = setup();
    const baseImpl = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation(async (cmd, args) => {
      const r = await baseImpl(cmd, args);
      if (cmd === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW) {
        const b = (args as { bounds: { x: number } }).bounds;
        // 表示ペアの 1 枚目を配置した直後にダイアログが開く
        if (b.x >= 0) dialogOpenRef.current = true;
      }
      return r;
    });

    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });

    expect(resizes().filter((r) => r.x >= 0)).toHaveLength(1);
  });

  it("選択するカラムが作り直しを待つ間に削除されたら、残っている先頭のカラムを選択する", async () => {
    const record = mockInvoke.getMockImplementation();
    let failed = false;
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW && !failed) {
        failed = true;
        throw new Error("timeout");
      }
      return record?.(cmd, args);
    });
    const { result } = setup();
    const { restoring } = await startRestore(result, vi.fn(), 500);

    await act(async () => {
      useAppStore.setState({ columns: columns.slice(1) });
      await vi.advanceTimersByTimeAsync(10_000);
      await restoring;
    });

    expect(result.current.activeColumnId).toBe("col-2");
    expect(localStorage.getItem(STORAGE_KEYS.ACTIVE_COLUMN_ID)).toBe("col-2");
    expect(creates().map((c) => c.columnId)).not.toContain("col-1");
  });

  it("復元が終わった後の切り替えではカラムを作成しない", async () => {
    const { result } = setup();
    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });
    calls.length = 0;

    await act(async () => {
      await result.current.selectColumn("col-4");
    });

    expect(creates()).toEqual([]);
    expect(resizes().some((r) => r.columnId === "col-4" && r.x >= 0)).toBe(
      true,
    );
  });

  it("残りのカラムの作成が終わったあとに選択中のカラムのアカウントのCookieを設定し直す", async () => {
    const acc2 = { ...account1, id: "acc-2", dataDirectory: "/data/acc-2" };
    useAppStore.setState({
      accounts: [account1, acc2],
      columns: columns.map((c, i) =>
        i % 2 === 1 ? { ...c, accountId: "acc-2" } : c,
      ),
    });
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const { result } = setup();

    const { restoring } = await startRestore(result, vi.fn(), 10_000);
    await act(async () => {
      await restoring;
    });

    const lastCreateIdx = calls
      .map((c) => c.cmd)
      .lastIndexOf(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const after = calls
      .slice(lastCreateIdx + 1)
      .filter((c) => c.cmd === IPC_COMMANDS.SET_COLUMN_COOKIES);
    expect(after.map((c) => c.columnId)).toEqual(["acc-1"]);
    expect(cookies().length).toBeGreaterThan(1);
  });

  it("起動中に未作成のカラムを作成した後は選択中のカラムのアカウントのCookieを設定し直す", async () => {
    const acc2 = { ...account1, id: "acc-2", dataDirectory: "/data/acc-2" };
    useAppStore.setState({
      accounts: [account1, acc2],
      columns: columns.map((c) =>
        c.id === "col-4" ? { ...c, accountId: "acc-2" } : c,
      ),
    });
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-1");
    const { result } = setup();
    await startRestore(result, vi.fn(), 500);
    calls.length = 0;

    await act(async () => {
      await result.current.selectColumn("col-4");
    });

    const createIdx = calls.findIndex(
      (c) => c.cmd === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW,
    );
    expect(createIdx).toBeGreaterThanOrEqual(0);
    const cookiesAfterCreate = calls
      .slice(createIdx + 1)
      .filter((c) => c.cmd === IPC_COMMANDS.SET_COLUMN_COOKIES);
    expect(cookiesAfterCreate.map((c) => c.columnId)).toEqual(["acc-2"]);
  });
});
