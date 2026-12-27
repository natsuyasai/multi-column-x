import { invoke } from "@tauri-apps/api/core";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  IPC_COMMANDS,
  IPC_EVENTS,
  OFFSCREEN,
  STORAGE_KEYS,
  WEBVIEW_SCRIPTS,
} from "../constants/ipc";
import {
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "../lib/columnBuildRegistry";
import { columnBuildSignature } from "../lib/columnBuildSignature";
import { setRootFontPx } from "../lib/uiScale";
import { autoReloadScheduler } from "../services/autoReloadScheduler";
import { resolveColumnDataDirectory } from "../services/externalColumn";
import { resetMobileMediaPopupSync } from "../services/mediaPopup";
import { useAppStore } from "../store/useAppStore";
import { useAutoReloadStore } from "../store/useAutoReloadStore";
import type { Account, Column } from "../types";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "../types";
import { mobileLayoutForViewport, useMobileColumns } from "./useMobileColumns";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

type ListenCallback = (event: { payload: string }) => void;
const capturedCallbacks = new Map<string, ListenCallback>();
const mockUnlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, cb: ListenCallback) => {
    capturedCallbacks.set(event, cb);
    return Promise.resolve(mockUnlisten);
  }),
}));

// resolveColumnDataDirectory は内部で invoke（IPC）を呼ぶため、実際の挙動を
// 模したデフォルト実装でモックする（既存アカウント検索ロジックのテストは維持しつつ、
// external カラムのテストではこのモックを上書きして解決済みパスを返させる）。
vi.mock("../services/externalColumn", () => ({
  isExternalColumn: vi.fn((column: Column) => column.pageType === "external"),
  resolveColumnDataDirectory: vi.fn(
    async (column: Column, accounts: Account[]) =>
      accounts.find((a) => a.id === column.accountId)?.dataDirectory,
  ),
}));

// 一斉読み込みの開始間隔（1 秒）は、実時間で待たないよう 0 にする
// （間隔そのものは useMobileColumns.startup.test.ts と mobileColumnActivation.test.ts で検証する）。
vi.mock("../lib/autoReloadScheduler", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/autoReloadScheduler")>()),
  BULK_LOAD_GAP_MS: 0,
}));

const mockInvoke = vi.mocked(invoke);
const mockResolveColumnDataDirectory = vi.mocked(resolveColumnDataDirectory);

const account1 = {
  id: "acc-1",
  label: "Account1",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const account2 = {
  id: "acc-2",
  label: "Account2",
  dataDirectory: "/data/acc-2",
  color: "#f91880",
  createdAt: "2026-01-01T00:00:00Z",
};

const column1 = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home" as const,
  homeTabName: "フォロー中",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto" as const,
  settings: { ...DEFAULT_COLUMN_SETTINGS },
};

const column2 = {
  id: "col-2",
  accountId: "acc-2",
  pageType: "home" as const,
  homeTabName: "フォロー中",
  width: 350,
  order: 1,
  gridRow: 1,
  gridCol: 2,
  heightMode: "auto" as const,
  settings: { ...DEFAULT_COLUMN_SETTINGS },
};

function renderMobileColumns(
  dialogOpen = false,
  recreateColumnWebview?: (columnId: string) => Promise<void>,
) {
  const dialogOpenRef = { current: dialogOpen };
  const recreateRef = { current: recreateColumnWebview ?? null };
  const rendered = renderHook(() =>
    useMobileColumns(dialogOpenRef, recreateRef),
  );
  return { ...rendered, dialogOpenRef };
}

describe("useMobileColumns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
    localStorage.clear();
    useAppStore.setState({
      accounts: [account1, account2],
      columns: [column1, column2],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileSwipeAreaEnabled: true,
        mobileSwipeAreaHeight: 28,
      },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** columnId ごとの resize_column_webview 呼び出し順・bounds を取得する。 */
  function resizeCallsByColumn() {
    const calls = mockInvoke.mock.calls.filter(
      (c) => c[0] === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW,
    );
    const order = calls.map(
      (c) => (c[1] as { bounds: { columnId: string } }).bounds.columnId,
    );
    const byId: Record<string, { x: number }> = {};
    for (const c of calls) {
      const bounds = (c[1] as { bounds: { columnId: string; x: number } })
        .bounds;
      byId[bounds.columnId] = bounds;
    }
    return { order, byId };
  }

  it("2カラム条件成立時、setActiveColumnがペア2枚を表示boundsでresizeし、アクティブカラムのresizeが最後に呼ばれる", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    const { order, byId } = resizeCallsByColumn();
    expect(order).toContain("col-1");
    expect(order).toContain("col-2");
    // アクティブカラム(col-1)のresizeが最後に呼ばれる（Kotlin側 activeColumnWebViewId が最後の show で決まるため）
    expect(order[order.length - 1]).toBe("col-1");
    expect(byId["col-1"].x).toBeGreaterThanOrEqual(0);
    expect(byId["col-2"].x).toBeGreaterThanOrEqual(0);
  });

  it("setActiveColumnの後は画面に表示されるカラムだけが表示中として公開される", async () => {
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    useAppStore.setState({ profileApiSupported: false });
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-2");
    });

    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual([
      "col-2",
    ]);
  });

  it("Profile非対応（profileApiSupported=false）では従来どおり1枚のみ表示する", async () => {
    useAppStore.setState({ profileApiSupported: false });
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    const { byId } = resizeCallsByColumn();
    expect(byId["col-1"].x).toBe(0);
    expect(byId["col-2"].x).toBe(OFFSCREEN.MOBILE_X);
  });

  it("設定OFF（mobileTwoColumnEnabled=false）でも1枚のみ表示する", async () => {
    useAppStore.setState({
      profileApiSupported: true,
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        mobileTwoColumnEnabled: false,
      },
    });
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    const { byId } = resizeCallsByColumn();
    expect(byId["col-1"].x).toBe(0);
    expect(byId["col-2"].x).toBe(OFFSCREEN.MOBILE_X);
  });

  it("setActiveColumnはリサイズ前にアクティブカラムのCookieを切り替える", async () => {
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    const commandSequence = mockInvoke.mock.calls.map((c) => c[0]);
    const cookieIdx = commandSequence.indexOf(IPC_COMMANDS.SET_COLUMN_COOKIES);
    const firstResizeIdx = commandSequence.indexOf(
      IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW,
    );
    expect(cookieIdx).toBeGreaterThanOrEqual(0);
    expect(firstResizeIdx).toBeGreaterThan(cookieIdx);
    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.SET_COLUMN_COOKIES, {
      accountId: "acc-1",
    });
  });

  it("1回だけ切り替えたときは従来どおり表示位置が更新される", async () => {
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    const { order, byId } = resizeCallsByColumn();
    expect(order).toContain("col-1");
    expect(order[order.length - 1]).toBe("col-1");
    expect(byId["col-1"].x).toBe(0);
    expect(byId["col-2"].x).toBe(OFFSCREEN.MOBILE_X);
  });

  it("切替の途中で別のカラムに切り替えたときは古い切替の残りの処理が行われない", async () => {
    // col-1 (acc-1) の Cookie 切替を手動で解決できるようにし、その解決前に
    // col-2 (acc-2) への切替を完了させる。
    let resolveCookieForAcc1: (() => void) | undefined;
    mockInvoke.mockImplementation((cmd: string, args?: unknown) => {
      if (
        cmd === IPC_COMMANDS.SET_COLUMN_COOKIES &&
        (args as { accountId: string } | undefined)?.accountId === "acc-1"
      ) {
        return new Promise<void>((resolve) => {
          resolveCookieForAcc1 = resolve;
        });
      }
      return Promise.resolve(undefined);
    });

    const { result } = renderMobileColumns();

    let pendingSetActiveColumnA: Promise<void> | undefined;
    act(() => {
      // col-1 への切替を開始する（setColumnCookies(acc-1) が pending のまま止まる）
      pendingSetActiveColumnA = result.current.setActiveColumn("col-1");
    });

    // col-1 の Cookie 切替が解決する前に col-2 へ切替を完了させる
    await act(async () => {
      await result.current.setActiveColumn("col-2");
    });

    // col-2 への切替（hidden: col-1 → shown: col-2）のみが resize 済み
    const { order: orderBeforeResolve } = resizeCallsByColumn();
    expect(orderBeforeResolve).toEqual(["col-1", "col-2"]);

    // col-1 の Cookie 切替を今解決させる
    resolveCookieForAcc1?.();
    await act(async () => {
      await pendingSetActiveColumnA;
    });

    const { order, byId } = resizeCallsByColumn();
    // col-1 への切替（古い切替）は Cookie 解決後も resize を一切呼ばない
    expect(order.filter((id) => id === "col-1").length).toBe(1);
    // 最後に表示されているのは col-2（新しい切替）
    expect(order[order.length - 1]).toBe("col-2");
    expect(byId["col-2"].x).toBe(0);
    expect(byId["col-1"].x).toBe(OFFSCREEN.MOBILE_X);
  });

  it("restoreMobileColumnsはlocalStorageのアクティブカラムを復元する", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-2");
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.restoreMobileColumns(
        useAppStore.getState().columns,
        useAppStore.getState().accounts,
      );
    });

    expect(result.current.activeColumnId).toBe("col-2");
    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.SET_COLUMN_COOKIES, {
      accountId: "acc-2",
    });
  });

  it("起動時の復元の後は選ばれたカラムが表示中として公開される", async () => {
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-2");
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.restoreMobileColumns(
        useAppStore.getState().columns,
        useAppStore.getState().accounts,
      );
    });

    expect([...useAutoReloadStore.getState().visibleColumnIds!]).toEqual([
      "col-2",
    ]);
  });

  it("起動時の復元でも設定した列数で表示される", async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1200,
    });
    try {
      const column3 = { ...column1, id: "col-3", order: 2, gridCol: 3 };
      const column4 = { ...column1, id: "col-4", order: 3, gridCol: 4 };
      useAppStore.setState({
        profileApiSupported: true,
        columns: [column1, column2, column3, column4],
        globalSettings: {
          ...useAppStore.getState().globalSettings,
          mobileTwoColumnEnabled: true,
          mobileColumnCount: 3,
        },
      });
      const { result } = renderMobileColumns();

      await act(async () => {
        await result.current.restoreMobileColumns(
          useAppStore.getState().columns,
          useAppStore.getState().accounts,
        );
      });

      const { order, byId } = resizeCallsByColumn();
      expect(order.slice().sort()).toEqual(["col-1", "col-2", "col-3"]);
      expect(order[order.length - 1]).toBe("col-1");
      expect(byId["col-1"].x).toBeGreaterThanOrEqual(0);
      expect(byId["col-2"].x).toBeGreaterThanOrEqual(0);
      expect(byId["col-3"].x).toBeGreaterThanOrEqual(0);
      expect(byId["col-4"]).toBeUndefined();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it("現在のアクティブカラムの表示が新しい列数の配置に更新される", async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1200,
    });
    try {
      const column3 = { ...column1, id: "col-3", order: 2, gridCol: 3 };
      const column4 = { ...column1, id: "col-4", order: 3, gridCol: 4 };
      useAppStore.setState({
        profileApiSupported: true,
        columns: [column1, column2, column3, column4],
        globalSettings: {
          ...useAppStore.getState().globalSettings,
          mobileTwoColumnEnabled: true,
          mobileColumnCount: 2,
        },
      });
      const { result } = renderMobileColumns();
      await act(async () => {
        await result.current.setActiveColumn("col-1");
      });
      expect(resizeCallsByColumn().byId["col-3"].x).toBeLessThan(0);

      mockInvoke.mockClear();
      useAppStore.setState({
        globalSettings: {
          ...useAppStore.getState().globalSettings,
          mobileColumnCount: 3,
        },
      });
      await act(async () => {
        await result.current.setActiveColumn("col-1");
      });

      const { order, byId } = resizeCallsByColumn();
      expect(byId["col-3"].x).toBeGreaterThanOrEqual(0);
      expect(byId["col-4"].x).toBeLessThan(0);
      expect(order[order.length - 1]).toBe("col-1");
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it("起動時の復元は端末の対応判定が未取得でも判定を待って最初から2列で配置する", async () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1200,
    });
    try {
      mockInvoke.mockImplementation(async (cmd) =>
        cmd === IPC_COMMANDS.IS_WEBVIEW_PROFILE_SUPPORTED ? true : undefined,
      );
      useAppStore.setState({
        profileApiSupported: false,
        globalSettings: {
          ...useAppStore.getState().globalSettings,
          mobileTwoColumnEnabled: true,
          mobileColumnCount: 2,
        },
      });
      const { result } = renderMobileColumns();

      await act(async () => {
        await result.current.restoreMobileColumns(
          useAppStore.getState().columns,
          useAppStore.getState().accounts,
        );
      });

      const { byId } = resizeCallsByColumn();
      expect(byId["col-1"].x).toBeGreaterThanOrEqual(0);
      expect(byId["col-2"].x).toBeGreaterThanOrEqual(0);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it("restoreMobileColumnsはexternalカラムをアカウントなしでもcreateColumnWebviewを呼び出す", async () => {
    const externalColumn = {
      ...column1,
      id: "col-external",
      pageType: "external" as const,
      accountId: "col-external",
      order: 2,
    };
    mockResolveColumnDataDirectory.mockImplementation(async (column) =>
      column.id === "col-external" ? "/data/external/col-external" : undefined,
    );
    useAppStore.setState({ columns: [externalColumn] });
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.restoreMobileColumns([externalColumn], []);
    });

    const createCall = mockInvoke.mock.calls.find(
      (c) => c[0] === IPC_COMMANDS.CREATE_COLUMN_WEBVIEW,
    );
    expect(createCall).toBeDefined();
    expect(
      (createCall?.[1] as { args: { dataDirectory: string } }).args
        .dataDirectory,
    ).toBe("/data/external/col-external");
  });

  it("保存されたアクティブカラムIDが存在しない場合はorder最小のカラムにフォールバックする", async () => {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_COLUMN_ID, "col-ghost");
    const { result } = renderMobileColumns();

    await act(async () => {
      await result.current.restoreMobileColumns(
        useAppStore.getState().columns,
        useAppStore.getState().accounts,
      );
    });

    // order が最小（0）の col-1 にフォールバックする
    expect(result.current.activeColumnId).toBe("col-1");
  });

  it("navigateColumnは端のカラムでは何もしない", () => {
    const { result } = renderMobileColumns();
    act(() => {
      // col-2 は order 最大（末尾）
      result.current.setActiveColumnIdState("col-2");
    });
    mockInvoke.mockClear();

    act(() => {
      // "left" は次のカラム（末尾より先）へ進もうとするため範囲外で no-op
      result.current.navigateColumn("left");
    });

    expect(result.current.activeColumnId).toBe("col-2");
    expect(result.current.swipeState).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("ダイアログ表示中はnavigateColumnが無効になる", () => {
    const { result, dialogOpenRef } = renderMobileColumns();
    act(() => {
      // col-1 は隣に col-2 が存在するため、本来は切替可能な状態
      result.current.setActiveColumnIdState("col-1");
    });
    dialogOpenRef.current = true;
    mockInvoke.mockClear();

    act(() => {
      result.current.navigateColumn("left");
    });

    expect(result.current.activeColumnId).toBe("col-1");
    expect(result.current.swipeState).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  describe("ダイアログ表示中のカラムの選択（カラムの作成・作り直し・削除の後に起きる）", () => {
    /** 表示位置（x が 0 以上）に置いたカラム */
    const placedOnScreen = () =>
      mockInvoke.mock.calls
        .filter(([command]) => command === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW)
        .map(
          ([, args]) =>
            (args as { bounds: { columnId: string; x: number } }).bounds,
        )
        .filter((bounds) => bounds.x >= 0)
        .map((bounds) => bounds.columnId);

    it("ダイアログ表示中は、選択だけを確定してカラムを表示位置に置かない", async () => {
      const { result } = renderMobileColumns(true);
      await act(async () => {
        await result.current.setActiveColumn("col-2");
      });

      expect(result.current.activeColumnId).toBe("col-2");
      expect(placedOnScreen()).toEqual([]);
    });

    it("Cookie の切り替えを待つ間にダイアログが開いたら、カラムを表示位置に置かない", async () => {
      const { result, dialogOpenRef } = renderMobileColumns();
      mockInvoke.mockImplementation(async (command) => {
        if (command === IPC_COMMANDS.SET_COLUMN_COOKIES) {
          dialogOpenRef.current = true;
        }
      });
      await act(async () => {
        await result.current.setActiveColumn("col-2");
      });

      expect(placedOnScreen()).toEqual([]);
    });

    it("非表示のカラムを退避する間にダイアログが開いたら、カラムを表示位置に置かない", async () => {
      const { result, dialogOpenRef } = renderMobileColumns();
      mockInvoke.mockImplementation(async (command) => {
        if (command === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW) {
          dialogOpenRef.current = true;
        }
      });
      await act(async () => {
        await result.current.setActiveColumn("col-2");
      });

      expect(placedOnScreen()).toEqual([]);
    });

    it("ダイアログを閉じた後の再配置で、選択したカラムが表示される", async () => {
      const { result, dialogOpenRef } = renderMobileColumns(true);
      await act(async () => {
        await result.current.setActiveColumn("col-2");
      });

      dialogOpenRef.current = false;
      await act(async () => {
        await result.current.setActiveColumn("col-2", {
          keepWindow: "sameCount",
        });
      });

      expect(placedOnScreen()).toEqual(["col-2"]);
    });
  });

  it("カラム切替時にswipeStateがswitchingになり400ms後に解除される", () => {
    vi.useFakeTimers();
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });

    act(() => {
      result.current.navigateColumn("left");
    });

    expect(result.current.swipeState).toEqual({
      direction: "left",
      phase: "switching",
    });

    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(result.current.swipeState).toBeNull();
  });

  it("カラム切替が確定するとflash_mobile_swipe_barがdirection付きで呼ばれる", () => {
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });
    mockInvoke.mockClear();

    act(() => {
      result.current.navigateColumn("left");
    });

    expect(mockInvoke).toHaveBeenCalledWith("flash_mobile_swipe_bar", {
      direction: "left",
    });
  });

  it("desktop（isMobile=false）ではnavigateColumnが確定してもflash_mobile_swipe_barを呼ばない", () => {
    useAppStore.setState({ isMobile: false });
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });
    mockInvoke.mockClear();

    act(() => {
      result.current.navigateColumn("left");
    });

    expect(result.current.swipeState).toEqual({
      direction: "left",
      phase: "switching",
    });
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "flash_mobile_swipe_bar",
      expect.anything(),
    );
  });

  it("端のカラムでnavigateColumnが早期returnするときはflash_mobile_swipe_barを呼ばない", () => {
    const { result } = renderMobileColumns();
    act(() => {
      // col-2 は order 最大（末尾）
      result.current.setActiveColumnIdState("col-2");
    });
    mockInvoke.mockClear();

    act(() => {
      result.current.navigateColumn("left");
    });

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("isMobileのときmobile-swipe-navigate/mobile-swipe-progressイベントを購読する", () => {
    renderMobileColumns();
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_NAVIGATE)).toBe(true);
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_PROGRESS)).toBe(true);
  });

  it("desktop（isMobile=false）ではmobile-swipe-navigate/mobile-swipe-progressイベントを購読しない", () => {
    useAppStore.setState({ isMobile: false });
    renderMobileColumns();
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_NAVIGATE)).toBe(false);
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_PROGRESS)).toBe(false);
  });

  it("mobile-swipe-navigateイベント受信でnavigateColumnと同じ遷移が実行される", () => {
    vi.useFakeTimers();
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_NAVIGATE)?.({
        payload: "left",
      });
    });

    expect(result.current.swipeState).toEqual({
      direction: "left",
      phase: "switching",
    });
  });

  it("mobile-swipe-progressイベントのpayloadがleft/rightならswipeStateがprogressになる", () => {
    renderMobileColumns();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_PROGRESS)?.({
        payload: "right",
      });
    });
  });

  it("mobile-swipe-progressイベントのpayloadが空文字列ならswipeStateがnullになる", () => {
    const { result } = renderMobileColumns();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_PROGRESS)?.({
        payload: "right",
      });
    });
    expect(result.current.swipeState).toEqual({
      direction: "right",
      phase: "progress",
    });

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_PROGRESS)?.({
        payload: "",
      });
    });
    expect(result.current.swipeState).toBeNull();
  });

  it("アンマウント時にイベントリスナをunlistenする", async () => {
    const { unmount } = renderMobileColumns();
    // listen() の Promise 解決を待ってからアンマウントする
    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    // unlisten 呼び出しは unlistenNavigate/unlistenProgress の then() 経由（マイクロタスク）のため
    // 1 tick 待ってから検証する
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockUnlisten).toHaveBeenCalled();
  });

  it("setSwipeProgressにleftを渡すとswipeStateがdirection:left, phase:progressになる", () => {
    const { result } = renderMobileColumns();

    act(() => {
      result.current.setSwipeProgress("left");
    });

    expect(result.current.swipeState).toEqual({
      direction: "left",
      phase: "progress",
    });
  });

  it("setSwipeProgressにrightを渡すとswipeStateがdirection:right, phase:progressになる", () => {
    const { result } = renderMobileColumns();

    act(() => {
      result.current.setSwipeProgress("right");
    });

    expect(result.current.swipeState).toEqual({
      direction: "right",
      phase: "progress",
    });
  });

  it("setSwipeProgressにnullを渡すとprogress中のswipeStateが解除される", () => {
    const { result } = renderMobileColumns();

    act(() => {
      result.current.setSwipeProgress("left");
    });
    expect(result.current.swipeState).not.toBeNull();

    act(() => {
      result.current.setSwipeProgress(null);
    });

    expect(result.current.swipeState).toBeNull();
  });

  it("isMobileのときmobile-swipe-double-tapイベントを購読する", () => {
    renderMobileColumns();
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)).toBe(
      true,
    );
  });

  it("desktop（isMobile=false）ではmobile-swipe-double-tapイベントを購読しない", () => {
    useAppStore.setState({ isMobile: false });
    renderMobileColumns();
    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)).toBe(
      false,
    );
  });

  it("mobile-swipe-double-tapイベント受信時にアクティブカラムをSCROLL_TOP_AND_RELOADする", () => {
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });
    mockInvoke.mockClear();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
    });

    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.EVAL_IN_WEBVIEW, {
      label: "column-col-1",
      script: WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    });
  });

  it("スワイプ領域のダブルタップで更新するとアクティブカラムの次の自動更新までの待ち時間が決め直される", () => {
    const resetSpy = vi.spyOn(autoReloadScheduler, "resetColumn");
    const { result } = renderMobileColumns();
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
    });

    expect(resetSpy).toHaveBeenCalledWith("col-1");
    resetSpy.mockRestore();
  });

  it("スワイプ領域のダブルタップで設定が変わったアクティブカラムは再構築される", () => {
    const recreate = vi.fn().mockResolvedValue(undefined);
    recordColumnBuild(
      column1.id,
      columnBuildSignature(column1, useAppStore.getState().globalSettings),
    );
    useAppStore.setState({
      columns: [
        {
          ...column1,
          settings: { ...column1.settings, blurImageEnabled: true },
        },
        column2,
      ],
    });
    const { result } = renderMobileColumns(false, recreate);
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });
    mockInvoke.mockClear();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
    });

    expect(recreate).toHaveBeenCalledWith("col-1");
    expect(mockInvoke).not.toHaveBeenCalledWith(
      IPC_COMMANDS.EVAL_IN_WEBVIEW,
      expect.anything(),
    );
  });

  it("スワイプ領域のダブルタップで設定が変わっていないアクティブカラムは再構築されず再読み込みされる", () => {
    const recreate = vi.fn().mockResolvedValue(undefined);
    recordColumnBuild(
      column1.id,
      columnBuildSignature(column1, useAppStore.getState().globalSettings),
    );
    const { result } = renderMobileColumns(false, recreate);
    act(() => {
      result.current.setActiveColumnIdState("col-1");
    });
    mockInvoke.mockClear();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
    });

    expect(recreate).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.EVAL_IN_WEBVIEW, {
      label: "column-col-1",
      script: WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    });
  });

  it("アクティブカラムが無い状態でmobile-swipe-double-tapイベントを受信しても何も呼ばれない", () => {
    renderMobileColumns();
    mockInvoke.mockClear();

    act(() => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
    });

    expect(mockInvoke).not.toHaveBeenCalledWith(
      IPC_COMMANDS.EVAL_IN_WEBVIEW,
      expect.anything(),
    );
  });
});

describe("mobileLayoutForViewport（UI倍率の反映）", () => {
  afterEach(() => {
    setRootFontPx(16);
    vi.unstubAllGlobals();
  });

  const columns: Column[] = [
    {
      id: "c1",
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: 0,
      gridCol: 1,
      gridRow: 1,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    },
  ];

  it("倍率1.0ではタブバー高さ56pxを引いた高さになる", () => {
    vi.stubGlobal("innerHeight", 800);
    expect(mobileLayoutForViewport(columns, "c1").c1.height).toBe(744);
  });

  it("倍率1.25ではタブバー高さ70pxを引いた高さになる", () => {
    vi.stubGlobal("innerHeight", 800);
    setRootFontPx(20);
    expect(mobileLayoutForViewport(columns, "c1").c1.height).toBe(730);
  });
});

describe("useMobileColumns（複数カラム表示での表示位置の維持）", () => {
  const mk = (id: string, order: number): Column => ({
    ...column1,
    id,
    order,
    gridCol: order + 1,
  });
  const colA = mk("col-a", 0);
  const colB = mk("col-b", 1);
  const colC = mk("col-c", 2);
  const colD = mk("col-d", 3);
  const colE = mk("col-e", 4);

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    localStorage.clear();
    useAppStore.setState({
      accounts: [account1],
      columns: [colA, colB, colC, colD],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
      },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: true,
    });
  });

  function setup() {
    const dialogOpenRef = { current: false };
    const recreateRef = { current: null };
    return renderHook(() => useMobileColumns(dialogOpenRef, recreateRef));
  }

  /** 直近の resize_column_webview で各カラムに送られた bounds を返す */
  function lastBounds() {
    const byId: Record<string, { x: number; width: number; height: number }> =
      {};
    const order: string[] = [];
    for (const c of mockInvoke.mock.calls) {
      if (c[0] !== IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW) continue;
      const b = (
        c[1] as {
          bounds: {
            columnId: string;
            x: number;
            width: number;
            height: number;
          };
        }
      ).bounds;
      byId[b.columnId] = b;
      order.push(b.columnId);
    }
    return { byId, order };
  }

  const visibleIds = () =>
    Object.entries(lastBounds().byId)
      .filter(([, b]) => b.x >= 0)
      .map(([id]) => id)
      .sort();

  async function show(
    result: { current: ReturnType<typeof useMobileColumns> },
    id: string,
  ) {
    await act(async () => {
      await result.current.setActiveColumn(id);
    });
    mockInvoke.mockClear();
  }

  it("表示中の右側カラムのタブを選ぶと表示位置は変わらずアクティブだけ切り替わる", async () => {
    const { result } = setup();
    await show(result, "col-a");

    await act(async () => {
      await result.current.selectColumn("col-b");
    });

    expect(visibleIds()).toEqual(["col-a", "col-b"]);
    expect(result.current.activeColumnId).toBe("col-b");
  });

  it("表示中の左側カラムのタブを選ぶと表示位置は変わらずアクティブだけ切り替わる", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      await result.current.selectColumn("col-b");
    });
    mockInvoke.mockClear();

    await act(async () => {
      await result.current.selectColumn("col-a");
    });

    expect(visibleIds()).toEqual(["col-a", "col-b"]);
    expect(result.current.activeColumnId).toBe("col-a");
  });

  it("表示されていないカラムのタブを選ぶとそのカラムを含む位置へ遷移する", async () => {
    const { result } = setup();
    await show(result, "col-a");

    await act(async () => {
      await result.current.selectColumn("col-c");
    });

    expect(visibleIds()).toEqual(["col-c", "col-d"]);
    expect(result.current.activeColumnId).toBe("col-c");
  });

  it("表示窓の内側へのスワイプ移動では表示位置は変わらない", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      result.current.navigateColumn("left"); // A -> B（窓 A,B）
    });
    await act(async () => {
      result.current.navigateColumn("left"); // B -> C（窓外へ → B,C）
    });
    await act(async () => {
      result.current.navigateColumn("right"); // C -> B（窓内）
    });
    mockInvoke.mockClear();

    await act(async () => {
      result.current.navigateColumn("left"); // B -> C（窓内）
    });

    expect(visibleIds()).toEqual(["col-b", "col-c"]);
    expect(result.current.activeColumnId).toBe("col-c");
  });

  it("表示窓の右端を越える方向へスワイプ移動すると表示位置が1カラム分ずれる", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      await result.current.selectColumn("col-b");
    });
    mockInvoke.mockClear();

    await act(async () => {
      result.current.navigateColumn("left");
    });

    expect(visibleIds()).toEqual(["col-b", "col-c"]);
    expect(result.current.activeColumnId).toBe("col-c");
  });

  it("表示窓の左端を越える方向へスワイプ移動すると表示位置が1カラム分ずれる", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      result.current.navigateColumn("left"); // A -> B
    });
    await act(async () => {
      result.current.navigateColumn("left"); // B -> C（窓 B,C）
    });
    await act(async () => {
      result.current.navigateColumn("right"); // C -> B（窓 B,C のまま）
    });
    mockInvoke.mockClear();

    await act(async () => {
      result.current.navigateColumn("right"); // B -> A（左端越え）
    });

    expect(visibleIds()).toEqual(["col-a", "col-b"]);
    expect(result.current.activeColumnId).toBe("col-a");
  });

  it("表示カラムを選択した後にカラムを追加すると従来どおりアクティブ基準で表示位置が決まる", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      await result.current.selectColumn("col-b");
    });
    useAppStore.setState({
      columns: [colA, colB, colC, colD, colE],
    });
    mockInvoke.mockClear();

    await act(async () => {
      await result.current.setActiveColumn("col-e");
    });

    expect(visibleIds()).toEqual(["col-d", "col-e"]);
    expect(result.current.activeColumnId).toBe("col-e");
  });

  it("表示中カラムのタブをタップしても各カラムWebViewの表示位置は変更されない", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      await result.current.setActiveColumn("col-a");
    });
    const before = lastBounds().byId;
    mockInvoke.mockClear();

    await act(async () => {
      await result.current.selectColumn("col-b");
    });

    const { byId, order } = lastBounds();
    expect(byId["col-a"]).toEqual(before["col-a"]);
    expect(byId["col-b"]).toEqual(before["col-b"]);
    expect(order[order.length - 1]).toBe("col-b");
  });

  /** 3カラムを2列表示し、右側の B を選択した状態にする */
  async function selectRightColumnOfThree() {
    useAppStore.setState({ columns: [colA, colB, colC] });
    const rendered = setup();
    await show(rendered.result, "col-a");
    await act(async () => {
      await rendered.result.current.selectColumn("col-b");
    });
    mockInvoke.mockClear();
    return rendered;
  }

  it("右側のカラムを選択した後に配置し直しても表示中のカラムの組は変わらない", async () => {
    const originalWidth = window.innerWidth;
    const { result } = await selectRightColumnOfThree();
    try {
      // 表示列数（2列）は変わらないまま画面サイズだけ変える
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 800,
      });
      await act(async () => {
        await result.current.setActiveColumn("col-b", {
          keepWindow: "sameCount",
        });
      });

      const { byId } = lastBounds();
      expect(visibleIds()).toEqual(["col-a", "col-b"]);
      expect(byId["col-a"].x).toBe(0);
      expect(byId["col-b"].x).toBe(400);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it("ダイアログを閉じた後の配置し直しでも表示中のカラムの組は変わらない", async () => {
    const { result } = await selectRightColumnOfThree();
    // ダイアログ表示中は全カラムを画面外へ退避する
    for (const [columnId, b] of Object.entries(
      mobileLayoutForViewport(useAppStore.getState().columns, null),
    )) {
      await invoke(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW, {
        bounds: { columnId, ...b },
      });
    }
    expect(visibleIds()).toEqual([]);
    mockInvoke.mockClear();

    await act(async () => {
      await result.current.setActiveColumn("col-b", {
        keepWindow: "sameCount",
      });
    });

    const { byId } = lastBounds();
    expect(visibleIds()).toEqual(["col-a", "col-b"]);
    expect(byId["col-a"].x).toBe(0);
    expect(byId["col-b"].x).toBeGreaterThan(0);
  });

  it("配置し直しで表示列数が変わる場合はアクティブカラム基準で表示位置が決まる", async () => {
    const { result } = setup();
    await show(result, "col-a");
    await act(async () => {
      await result.current.selectColumn("col-b");
    });
    useAppStore.setState({
      globalSettings: {
        ...useAppStore.getState().globalSettings,
        mobileColumnCount: 3,
      },
    });
    mockInvoke.mockClear();

    await act(async () => {
      await result.current.setActiveColumn("col-b", {
        keepWindow: "sameCount",
      });
    });

    expect(visibleIds()).toEqual(["col-b", "col-c", "col-d"]);
  });
});

describe("useMobileColumns（複数カラム表示フラグのネイティブ同期）", () => {
  const originalWidth = window.innerWidth;
  const setWidth = (width: number) =>
    Object.defineProperty(window, "innerWidth", {
      value: width,
      configurable: true,
      writable: true,
    });
  const ACTIVE = IPC_COMMANDS.SET_MOBILE_MEDIA_POPUP_ACTIVE;

  beforeEach(() => {
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    resetMobileMediaPopupSync();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
    localStorage.clear();
    setWidth(1000);
    useAppStore.setState({
      accounts: [account1, account2],
      columns: [column1, column2],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
      },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: true,
    });
  });

  afterEach(() => {
    setWidth(originalWidth);
  });

  function setup() {
    const dialogOpenRef = { current: false };
    const recreateRef = { current: null };
    return renderHook(() => useMobileColumns(dialogOpenRef, recreateRef));
  }

  /** set_mobile_media_popup_active に送られた active の履歴 */
  function activeCalls() {
    return mockInvoke.mock.calls
      .filter((c) => c[0] === ACTIVE)
      .map((c) => (c[1] as { active: boolean }).active);
  }

  it("表示列数が2列から1列に変わると各カラムのポップアップ表示が無効に切り替わる", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    expect(activeCalls()).toEqual([true]);

    setWidth(500);
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    expect(activeCalls()).toEqual([true, false]);
  });

  it("表示列数が1列から2列に変わると各カラムのポップアップ表示が有効に切り替わる", async () => {
    setWidth(500);
    const { result } = setup();
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    expect(activeCalls()).toEqual([false]);

    setWidth(1000);
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    expect(activeCalls()).toEqual([false, true]);
  });

  it("表示列数が変わらないときは再通知しない", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    await act(async () => {
      await result.current.setActiveColumn("col-2");
    });

    expect(activeCalls()).toEqual([true]);
  });

  it("登録カラムが1つだけなら複数列設定でも無効を通知する", async () => {
    useAppStore.setState({ columns: [column1] });
    const { result } = setup();
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    expect(activeCalls()).toEqual([false]);
  });

  it("デスクトップでは複数カラム表示フラグを通知しない", async () => {
    useAppStore.setState({ isMobile: false });
    const { result } = setup();
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });

    expect(activeCalls()).toEqual([]);
  });

  it("起動時の復元ではカラム作成より先に複数カラム表示フラグを通知する", async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.restoreMobileColumns(
        [column1, column2],
        [account1, account2],
      );
    });

    const names = mockInvoke.mock.calls.map((c) => c[0]);
    const syncIdx = names.indexOf(ACTIVE);
    const createIdx = names.indexOf(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    expect(activeCalls()).toEqual([true]);
    expect(syncIdx).toBeGreaterThanOrEqual(0);
    expect(createIdx).toBeGreaterThan(syncIdx);
  });
});

describe("useMobileColumns（指で操作したカラムの選択）", () => {
  const mk = (id: string, order: number, accountId = "acc-1"): Column => ({
    ...column1,
    id,
    accountId,
    order,
    gridCol: order + 1,
  });
  const colA = mk("col-a", 0);
  const colB = mk("col-b", 1, "acc-2");
  const colC = mk("col-c", 2);
  const originalWidth = window.innerWidth;
  const setWidth = (width: number) =>
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    resetMobileMediaPopupSync();
    capturedCallbacks.clear();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
    localStorage.clear();
    setWidth(800);
    useAppStore.setState({
      accounts: [account1, account2],
      columns: [colA, colB, colC],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
      },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: true,
    });
  });

  afterEach(() => {
    setWidth(originalWidth);
  });

  /** 非同期の切り替え処理（Cookie 切替と表示位置の更新）の完了を待つ */
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  async function touch(columnId: string) {
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_COLUMN_TOUCHED)?.({
        payload: columnId,
      });
      await flush();
    });
  }

  function resizeCalls() {
    return mockInvoke.mock.calls
      .filter((c) => c[0] === IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW)
      .map(
        (c) =>
          (
            c[1] as {
              bounds: {
                columnId: string;
                x: number;
                y: number;
                width: number;
                height: number;
              };
            }
          ).bounds,
      );
  }

  const boundsById = () =>
    Object.fromEntries(resizeCalls().map((b) => [b.columnId, b]));

  const cookieAccounts = () =>
    mockInvoke.mock.calls
      .filter((c) => c[0] === IPC_COMMANDS.SET_COLUMN_COOKIES)
      .map((c) => (c[1] as { accountId: string }).accountId);

  /** A,B を2列表示し、A を選択中にする */
  async function showColumnA(dialogOpen = false) {
    const rendered = renderMobileColumns(dialogOpen);
    await act(async () => {
      await rendered.result.current.setActiveColumn("col-a");
    });
    const before = boundsById();
    mockInvoke.mockClear();
    return { ...rendered, before };
  }

  it("通知されたカラムが選択中になり配置は変わらない", async () => {
    const { result, before } = await showColumnA();

    await touch("col-b");

    expect(result.current.activeColumnId).toBe("col-b");
    expect(boundsById()).toEqual(before);
  });

  it("切り替え後のスワイプ領域のダブルタップは切り替え後のカラムを更新する", async () => {
    await showColumnA();
    await touch("col-b");
    mockInvoke.mockClear();

    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_DOUBLE_TAP)?.({
        payload: "",
      });
      await flush();
    });

    expect(mockInvoke).toHaveBeenCalledWith(IPC_COMMANDS.EVAL_IN_WEBVIEW, {
      label: "column-col-b",
      script: WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    });
  });

  it("切り替え後のスワイプは切り替え後のカラムを起点にする", async () => {
    const { result } = await showColumnA();
    await touch("col-b");

    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_SWIPE_NAVIGATE)?.({
        payload: "left",
      });
      await flush();
    });

    expect(result.current.activeColumnId).toBe("col-c");
  });

  it("切り替え後の選択は画面の再読み込み後に引き継がれる", async () => {
    const first = await showColumnA();
    await touch("col-b");
    first.unmount();

    const { result } = renderMobileColumns();
    await act(async () => {
      await result.current.restoreMobileColumns(
        useAppStore.getState().columns,
        useAppStore.getState().accounts,
      );
    });

    expect(result.current.activeColumnId).toBe("col-b");
  });

  it("選択中カラムの通知を受けても何も変わらない", async () => {
    const { result } = await showColumnA();

    await touch("col-a");

    expect(result.current.activeColumnId).toBe("col-a");
    expect(resizeCalls()).toEqual([]);
  });

  it("ダイアログが開いている間の通知は無視する", async () => {
    const { result, dialogOpenRef } = await showColumnA();
    dialogOpenRef.current = true;

    await touch("col-b");

    expect(result.current.activeColumnId).toBe("col-a");
    expect(resizeCalls()).toEqual([]);
  });

  it("表示中でないカラムや存在しないカラムの通知は無視する", async () => {
    const { result } = await showColumnA();

    await touch("col-c");
    await touch("col-unknown");
    await touch("");

    expect(result.current.activeColumnId).toBe("col-a");
    expect(resizeCalls()).toEqual([]);
  });

  it("削除済みカラムの通知は無視する", async () => {
    const { result } = await showColumnA();
    useAppStore.setState({ columns: [colA, colC] });

    await touch("col-b");

    expect(result.current.activeColumnId).toBe("col-a");
    expect(resizeCalls()).toEqual([]);
  });

  it("切り替え後は戻る操作の対象が切り替え後のカラムになる", async () => {
    await showColumnA();

    await touch("col-b");

    // ネイティブの戻る操作の対象は、最後に表示したカラムで決まる
    const shown = resizeCalls().filter((b) => b.x >= 0);
    expect(shown[shown.length - 1].columnId).toBe("col-b");
  });

  /** 指定コマンドの最初の呼び出しを、手動で解決するまで保留にする */
  function holdFirst(command: string) {
    const held: { release?: () => void } = {};
    let used = false;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === command && !used) {
        used = true;
        return new Promise<void>((resolve) => {
          held.release = resolve;
        });
      }
      return Promise.resolve(undefined);
    });
    return held;
  }

  it.each([
    ["カラム作成中", IPC_COMMANDS.CREATE_COLUMN_WEBVIEW],
    ["Cookie 設定中", IPC_COMMANDS.SET_COLUMN_COOKIES],
    ["表示位置の反映中", IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW],
  ])(
    "起動時の復元中に切り替えた選択は復元完了で上書きされない（%s）",
    async (_timing, command) => {
      const held = holdFirst(command);
      const { result } = renderMobileColumns();
      let restoring: Promise<void> | undefined;
      await act(async () => {
        restoring = result.current.restoreMobileColumns(
          useAppStore.getState().columns,
          useAppStore.getState().accounts,
        );
        await flush();
      });
      expect(held.release).toBeDefined();

      await touch("col-b");
      mockInvoke.mockClear();
      await act(async () => {
        held.release?.();
        await restoring;
        await flush();
      });

      expect(result.current.activeColumnId).toBe("col-b");
      expect(localStorage.getItem(STORAGE_KEYS.ACTIVE_COLUMN_ID)).toBe("col-b");
      // 通知の後に、元の選択カラムの Cookie を設定し直さない
      expect(cookieAccounts()).not.toContain("acc-1");
      // 復元の終了時点で最後に表示したのは切り替え後のカラム
      const shown = resizeCalls().filter((b) => b.x >= 0);
      expect(shown[shown.length - 1]?.columnId).toBe("col-b");
    },
  );

  it("desktop（isMobile=false）ではmobile-column-touchedイベントを購読しない", () => {
    useAppStore.setState({ isMobile: false });
    renderMobileColumns();

    expect(capturedCallbacks.has(IPC_EVENTS.MOBILE_COLUMN_TOUCHED)).toBe(false);
  });
});
