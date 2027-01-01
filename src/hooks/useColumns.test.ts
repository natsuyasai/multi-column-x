import { invoke } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import i18n from "@/i18n";
import { OFFSCREEN } from "../constants/ipc";
import {
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "../lib/columnBuildRegistry";
import { columnBuildSignature } from "../lib/columnBuildSignature";
import {
  deleteExternalColumnData,
  resolveColumnDataDirectory,
} from "../services/externalColumn";
import { useAppStore } from "../store/useAppStore";
import type { Account, Column } from "../types";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "../types";
import { useAccountNoticeReceiver } from "./accountNoticeChannel";
import { resetColumnRebuildQueue } from "./columnRebuildQueue";
import type { AccountNotice } from "./useAccounts";
import { useColumns } from "./useColumns";
import { useSettingsApplyHandlers } from "./useSettingsApplyHandlers";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

// desktop パスの Linux 用 useEffect が platform() を呼ぶため、Windows 相当でモックする。
vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "windows"),
}));

// resolveColumnDataDirectory は内部で invoke（IPC）を呼ぶため、実際の挙動を
// 模したデフォルト実装でモックする（既存アカウント検索ロジックのテストは維持しつつ、
// external カラムのテストではこのモックを上書きして解決済みパスを返させる）。
vi.mock("../services/externalColumn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/externalColumn")>()),
  isExternalColumn: vi.fn((column: Column) => column.pageType === "external"),
  resolveColumnDataDirectory: vi.fn(
    async (column: Column, accounts: Account[]) =>
      accounts.find((a) => a.id === column.accountId)?.dataDirectory,
  ),
  deleteExternalColumnData: vi.fn(),
}));

// calculateGridBounds のテストは src/lib/gridLayout.test.ts へ移動した

const mockResolveColumnDataDirectory = vi.mocked(resolveColumnDataDirectory);
const mockDeleteExternalColumnData = vi.mocked(deleteExternalColumnData);

describe("useColumns mobile", () => {
  const mockInvoke = vi.mocked(invoke);

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [
        {
          id: "col-1",
          accountId: "acc-1",
          pageType: "home",
          homeTabName: "フォロー中",
          width: 350,
          order: 0,
          gridRow: 1,
          gridCol: 1,
          heightMode: "auto",
          settings: {
            autoReloadEnabled: true,
            autoReloadInterval: 60,
            showCountdown: true,
            hideHeaderEnabled: true,
            hideTweetInputEnabled: true,
            showCustomMenu: false,
            scrollPosRestoreEnabled: true,
            customCSS: "",
            visibleLinks: [],
            smallImageEnabled: false,
            smallImageWidth: "50%",
            blurImageEnabled: false,
            blurImageAmount: "10px",
            ngWords: [],
            repostHiddenUserIds: [],
            whitelistEnabled: false,
            whitelistWords: [],
            returnToLastReadEnabled: false,
          },
        },
        {
          id: "col-2",
          accountId: "acc-1",
          pageType: "home",
          homeTabName: "フォロー中",
          width: 350,
          order: 1,
          gridRow: 1,
          gridCol: 2,
          heightMode: "auto",
          settings: {
            autoReloadEnabled: true,
            autoReloadInterval: 60,
            showCountdown: true,
            hideHeaderEnabled: true,
            hideTweetInputEnabled: true,
            showCustomMenu: false,
            scrollPosRestoreEnabled: true,
            customCSS: "",
            visibleLinks: [],
            smallImageEnabled: false,
            smallImageWidth: "50%",
            blurImageEnabled: false,
            blurImageAmount: "10px",
            ngWords: [],
            repostHiddenUserIds: [],
            whitelistEnabled: false,
            whitelistWords: [],
            returnToLastReadEnabled: false,
          },
        },
        {
          id: "col-3",
          accountId: "acc-1",
          pageType: "home",
          homeTabName: "フォロー中",
          width: 350,
          order: 2,
          gridRow: 1,
          gridCol: 3,
          heightMode: "auto",
          settings: {
            autoReloadEnabled: true,
            autoReloadInterval: 60,
            showCountdown: true,
            hideHeaderEnabled: true,
            hideTweetInputEnabled: true,
            showCustomMenu: false,
            scrollPosRestoreEnabled: true,
            customCSS: "",
            visibleLinks: [],
            smallImageEnabled: false,
            smallImageWidth: "50%",
            blurImageEnabled: false,
            blurImageAmount: "10px",
            ngWords: [],
            repostHiddenUserIds: [],
            whitelistEnabled: false,
            whitelistWords: [],
            returnToLastReadEnabled: false,
          },
        },
      ],
      globalSettings: {
        theme: "dark",
        customCSS: "",
        windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
        defaultAutoReloadEnabled: true,
        defaultAutoReloadInterval: 60,
        defaultShowCountdown: true,
        defaultHideHeaderEnabled: true,
        defaultHideTweetInputEnabled: true,
        defaultShowCustomMenu: false,
        defaultScrollPosRestoreEnabled: true,
        defaultColumnCustomCSS: "",
        popupEscCloseEnabled: true,
        composeKeepOpen: true,
        videoAutoPlayStopEnabled: false,
        imagePopupEnabled: true,
        videoPopupEnabled: true,
        mediaPreviewEnabled: false,
        mediaPreviewMaxSize: "large",
        mediaPreviewWhileInactive: false,
        mediaPreviewSound: true,
        popupWindowBoundsMode: "fixed",
        smallImageEnabled: false,
        smallImageWidth: "50%",
        blurImageEnabled: false,
        blurImageAmount: "10px",
        hideAdEnabled: false,
        hideGrokButtonEnabled: false,
        apiRateLimitMonitorEnabled: true,
        autoReloadTiming: "jitter",
        autoReloadSkipWhenInactive: false,
        autoReloadSkipWhenMinimized: true,
        autoReloadSkipHiddenColumns: false,
        autoReloadAccountMaxStarts: 4,
        columnScale: "default",
        uiScale: "auto",
        language: "auto",
        useXAppForCompose: false,
        mobileSwipeAreaEnabled: true,
        mobileSwipeAreaHeight: 28,
        mobileSwipeAreaOpacity: 50,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
        presets: [],
        ngWords: [],
        repostHiddenUserIds: [],
        pendingDataDirectoryDeletions: [],
        hardwareVideoDecodeEnabled: true,
        h264DownloadPromptDismissed: false,
        linuxNativeWaylandEnabled: false,
        columnSuspendEnabled: false,
      },
      isLoaded: true,
      isMobile: true,
      profileApiSupported: false,
    });
  });

  it("setActiveColumn はアクティブ列を (0, 0) に、非アクティブ列を (-99999, 0) に移動する", async () => {
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    // col-1 should be at (0, 0), col-2 at (-99999, 0)
    const calls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    const col1Call = calls.find(
      (c) => (c[1] as any).bounds.columnId === "col-1",
    );
    const col2Call = calls.find(
      (c) => (c[1] as any).bounds.columnId === "col-2",
    );
    expect(col1Call?.[1]).toMatchObject({
      bounds: { columnId: "col-1", x: 0, y: 0 },
    });
    expect(col2Call?.[1]).toMatchObject({
      bounds: { columnId: "col-2", x: -99999, y: 0 },
    });
  });

  it("recreateColumnWebview は対象カラムを remove してから create し直す", async () => {
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateColumnWebview("col-1");
    });

    const removeIdx = mockInvoke.mock.calls.findIndex(
      (c) =>
        c[0] === "remove_column_webview" && (c[1] as any).columnId === "col-1",
    );
    const createIdx = mockInvoke.mock.calls.findIndex(
      (c) =>
        c[0] === "create_column_webview" &&
        (c[1] as any).args.column.id === "col-1",
    );
    expect(removeIdx).toBeGreaterThanOrEqual(0);
    expect(createIdx).toBeGreaterThanOrEqual(0);
    // remove が create より前に呼ばれる（クラッシュ状態の WebView を破棄してから再作成）
    expect(removeIdx).toBeLessThan(createIdx);
  });

  it("recreateColumnWebview は存在しないカラムでは何もしない", async () => {
    const { result } = renderHook(() => useColumns());
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateColumnWebview("col-unknown");
    });

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("モバイルで表示ペアに含まれないカラムを作り直してもアクティブカラムの再配置は行わない", async () => {
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    // profileApiSupported: false のため1カラム表示（表示ペアは col-1 のみ）。
    // col-3 は表示ペアに含まれない。
    await act(async () => {
      await result.current.recreateColumnWebview("col-3");
    });

    // 表示ペアに含まれないため setActiveColumn による再配置(resize)は発生しない
    const resizeCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    expect(resizeCalls).toHaveLength(0);
  });

  // create_column_webview の応答だけを止めて、作り直しの途中の状態を作る
  function holdCreateColumnWebview() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "create_column_webview") await gate;
      return undefined;
    });
    return release;
  }

  it("作り直しの途中のカラムを選択すると作り直しの後に表示される", async () => {
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    const release = holdCreateColumnWebview();

    let recreating: Promise<void> = Promise.resolve();
    await act(async () => {
      recreating = result.current.recreateColumnWebview("col-2");
      await vi.waitFor(() =>
        expect(
          mockInvoke.mock.calls.some((c) => c[0] === "create_column_webview"),
        ).toBe(true),
      );
    });
    // 作り直しが終わる前に、表示されていなかったカラムを選択する
    await act(async () => {
      await result.current.setActiveColumn("col-2");
    });
    mockInvoke.mockClear();
    await act(async () => {
      release();
      await recreating;
    });

    const shown = mockInvoke.mock.calls.find(
      (c) =>
        c[0] === "resize_column_webview" &&
        (c[1] as any).bounds.columnId === "col-2" &&
        (c[1] as any).bounds.x === 0,
    );
    expect(shown).toBeDefined();
  });

  it("作り直しの途中で選択中のカラムを切り替えると切り替え先が表示されたままになる", async () => {
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    const release = holdCreateColumnWebview();

    let recreating: Promise<void> = Promise.resolve();
    await act(async () => {
      recreating = result.current.recreateColumnWebview("col-1");
      await vi.waitFor(() =>
        expect(
          mockInvoke.mock.calls.some((c) => c[0] === "create_column_webview"),
        ).toBe(true),
      );
    });
    await act(async () => {
      await result.current.setActiveColumn("col-2");
    });
    await act(async () => {
      release();
      await recreating;
    });

    expect(result.current.activeColumnId).toBe("col-2");
    const shownCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview" && (c[1] as any).bounds.x === 0,
    );
    const lastShown = shownCalls[shownCalls.length - 1];
    expect((lastShown?.[1] as any).bounds.columnId).toBe("col-2");
  });

  it("handleRemoveColumn でアクティブ列を削除すると order が最小の列がアクティブになる", async () => {
    const { result } = renderHook(() => useColumns());
    // set col-1 active first
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    // remove col-1 (active)
    await act(async () => {
      await result.current.handleRemoveColumn("col-1");
    });
    // col-2 should become active
    expect(result.current.activeColumnId).toBe("col-2");
  });

  it("2カラム表示中に非アクティブな右隣カラムを削除すると、アクティブカラムはそのままで新しい右隣が再配置される", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderHook(() => useColumns());
    // col-1 をアクティブにする（2カラム条件成立 → 表示ペアは col-1/col-2）
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    // 非アクティブな右隣（col-2）を削除する
    await act(async () => {
      await result.current.handleRemoveColumn("col-2");
    });

    // アクティブカラムは col-1 のまま
    expect(result.current.activeColumnId).toBe("col-1");
    // 再配置がトリガーされ、新しい右隣 col-3 が表示座標（x >= 0）で resize される
    const calls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    const col1Call = calls.find(
      (c) => (c[1] as any).bounds.columnId === "col-1",
    );
    const col3Call = calls.find(
      (c) => (c[1] as any).bounds.columnId === "col-3",
    );
    expect(col1Call?.[1]).toMatchObject({
      bounds: { columnId: "col-1", x: 0 },
    });
    expect((col3Call?.[1] as any).bounds.x).toBeGreaterThanOrEqual(0);
  });

  it("2カラム表示中にアクティブカラムを削除すると、従来どおり次のカラムに切り替わる", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    // アクティブカラム（col-1）を削除する
    await act(async () => {
      await result.current.handleRemoveColumn("col-1");
    });

    // order が次に小さい col-2 がアクティブになる（既存動作の回帰確認）
    expect(result.current.activeColumnId).toBe("col-2");
  });

  it("表示ペアに含まれないカラムを削除しても余分な再配置は発生しない", async () => {
    // profileApiSupported が false のため 1カラム表示（表示ペアは col-1 のみ）
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    // 表示ペアに含まれない col-3（非表示状態）を削除する
    await act(async () => {
      await result.current.handleRemoveColumn("col-3");
    });

    // アクティブカラムは変化せず、余分な resize_column_webview 呼び出しも発生しない
    expect(result.current.activeColumnId).toBe("col-1");
    const resizeCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    expect(resizeCalls).toHaveLength(0);
  });

  it("表示窓を維持したままアクティブな右側カラムを選んだ後に左側の表示カラムを作り直しても表示窓は動かない", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    // col-2 を選んでも表示窓は col-1,col-2 のまま
    await act(async () => {
      await result.current.selectColumn("col-2");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateColumnWebview("col-1");
    });

    const resizeCalls = mockInvoke.mock.calls.filter(
      (c) => c[0] === "resize_column_webview",
    );
    const boundsOf = (id: string) =>
      (
        resizeCalls.find((c) => (c[1] as any).bounds.columnId === id)?.[1] as {
          bounds: { x: number };
        }
      )?.bounds;
    expect(boundsOf("col-1")?.x).toBeGreaterThanOrEqual(0);
    expect(boundsOf("col-3")?.x ?? -1).toBeLessThan(0);
  });

  it("表示窓の左側の非アクティブカラムを削除すると表示窓の再配置で新しい隣が表示される", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    // 表示窓 col-1,col-2 のままアクティブを col-2 にする
    await act(async () => {
      await result.current.selectColumn("col-2");
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleRemoveColumn("col-1");
    });

    expect(result.current.activeColumnId).toBe("col-2");
    const col3Call = mockInvoke.mock.calls.find(
      (c) =>
        c[0] === "resize_column_webview" &&
        (c[1] as any).bounds.columnId === "col-3",
    );
    expect((col3Call?.[1] as any)?.bounds.x).toBeGreaterThanOrEqual(0);
  });

  it("ダイアログを閉じた後の配置し直しでも表示中のカラムの組は変わらない", async () => {
    useAppStore.setState({ profileApiSupported: true });
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.setActiveColumn("col-1");
    });
    await act(async () => {
      await result.current.selectColumn("col-2");
    });
    // ダイアログを開くと全カラムが画面外へ退避される
    await act(async () => {
      await result.current.hideColumnWebviews();
    });
    mockInvoke.mockClear();

    // ダイアログを閉じると配置し直しが行われる
    await act(async () => {
      await result.current.recalculateAllBounds();
    });

    const xOf = (id: string) =>
      (
        mockInvoke.mock.calls.find(
          (c) =>
            c[0] === "resize_column_webview" &&
            (c[1] as any).bounds.columnId === id,
        )?.[1] as any
      )?.bounds.x;
    expect(xOf("col-1")).toBe(0);
    expect(xOf("col-2")).toBeGreaterThan(0);
    expect(xOf("col-3")).toBeLessThan(0);
  });
});

describe("useColumns desktop recreateAllWebviews", () => {
  const mockInvoke = vi.mocked(invoke);

  // desktop の restoreColumns は containerRef.current.clientHeight を読む。
  // jsdom は clientHeight を計測しないため、固定値を返す div を ref に差し込む。
  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [makeColumn("col-1", 1), makeColumn("col-2", 2)],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  /** columnId ごとに最後の resize_column_webview 呼び出しの bounds を返す。 */
  function lastResizeBoundsById(): Record<string, { x: number }> {
    const result: Record<string, { x: number }> = {};
    for (const call of mockInvoke.mock.calls) {
      if (call[0] !== "resize_column_webview") continue;
      const bounds = (call[1] as { bounds: { columnId: string; x: number } })
        .bounds;
      result[bounds.columnId] = bounds;
    }
    return result;
  }

  it("ダイアログ表示中に recreateAllWebviews すると再生成後にカラムをオフスクリーンへ再退避する", async () => {
    // 回帰: 再認証（AccountManager ダイアログ表示中）に列を再読み込みすると、
    // recreateAllWebviews が列 WebView を前面に表示し直して TopBar/ダイアログを
    // 操作不能にしていた。ダイアログ表示中は再生成後も退避を維持する。
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    act(() => {
      result.current.setDialogOpen(true);
    });
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateAllWebviews();
    });

    const last = lastResizeBoundsById();
    expect(last["col-1"]?.x).toBe(OFFSCREEN.DESKTOP_X);
    expect(last["col-2"]?.x).toBe(OFFSCREEN.DESKTOP_X);
  });

  it("ダイアログ非表示中の recreateAllWebviews はカラムを通常座標に配置する（退避しない）", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    // dialogOpen は既定 false
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateAllWebviews();
    });

    const last = lastResizeBoundsById();
    expect(last["col-1"]?.x).not.toBe(OFFSCREEN.DESKTOP_X);
    expect(last["col-2"]?.x).not.toBe(OFFSCREEN.DESKTOP_X);
  });
});

describe("useColumns desktop loadPresetAndRecreateWebviews", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(
    id: string,
    gridCol: number,
    widthOverride?: number,
  ): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: widthOverride ?? 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  // 読み込み前: カラム A・B。プリセット: A'（A と同じ id・width 違い）・C
  const columnA = makeColumn("col-a", 1);
  const columnB = makeColumn("col-b", 2);
  const columnAPrime = makeColumn("col-a", 1, 500);
  const columnC = makeColumn("col-c", 2);

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [columnA, columnB],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        presets: [
          {
            id: "preset-1",
            name: "プリセット1",
            columns: [columnAPrime, columnC],
          },
        ],
      },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  /** invoke 呼び出し全体から create/remove の呼び出し順・引数を拾う */
  function callsOf(command: string) {
    return mockInvoke.mock.calls.filter((c) => c[0] === command);
  }

  it("プリセットを読み込むと読み込み前の全カラムの表示が破棄される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.loadPresetAndRecreateWebviews("preset-1");
    });

    const removedIds = callsOf("remove_column_webview").map(
      (c) => (c[1] as { columnId: string }).columnId,
    );
    expect(removedIds).toContain("col-a");
    expect(removedIds).toContain("col-b");
  });

  it("プリセットを読み込むとプリセットのカラムの表示が作られる", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.loadPresetAndRecreateWebviews("preset-1");
    });

    const createdIds = callsOf("create_column_webview").map(
      (c) => (c[1] as { args: { column: Column } }).args.column.id,
    );
    expect(createdIds).toContain("col-a");
    expect(createdIds).toContain("col-c");
    // 読み込み前のカラムのうちプリセット側に存在しない col-b は作り直されない
    expect(createdIds).not.toContain("col-b");
  });

  it("同じIDのカラムがあってもプリセット側の設定で作り直される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.loadPresetAndRecreateWebviews("preset-1");
    });

    const removeIdx = mockInvoke.mock.calls.findIndex(
      (c) =>
        c[0] === "remove_column_webview" &&
        (c[1] as { columnId: string }).columnId === "col-a",
    );
    const createIdx = mockInvoke.mock.calls.findIndex(
      (c) =>
        c[0] === "create_column_webview" &&
        (c[1] as { args: { column: Column } }).args.column.id === "col-a",
    );
    expect(removeIdx).toBeGreaterThanOrEqual(0);
    expect(createIdx).toBeGreaterThan(removeIdx);

    const createCall = mockInvoke.mock.calls[createIdx] as [
      string,
      { args: { column: Column } },
    ];
    // A' の設定（width: 500）で作り直されていること
    expect(createCall[1].args.column.width).toBe(500);
  });

  it("存在しないプリセットIDのときはカラムの表示を変更しない", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.loadPresetAndRecreateWebviews("not-exist");
    });

    expect(callsOf("remove_column_webview")).toHaveLength(0);
    expect(callsOf("create_column_webview")).toHaveLength(0);
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-a",
      "col-b",
    ]);
  });
});

describe("useColumns desktop replaceColumnsAndRecreateWebviews（バックアップ復元）", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(ref: { current: HTMLDivElement | null }) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: 900,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [makeColumn("old-1", 1), makeColumn("old-2", 2)],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  it("旧カラムの表示を破棄してから置換を適用し、置換後のカラムの表示を作る", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    const order: string[] = [];
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "remove_column_webview") {
        order.push(`remove:${(args as { columnId: string }).columnId}`);
      }
      if (cmd === "create_column_webview") {
        order.push(
          `create:${(args as { args: { column: Column } }).args.column.id}`,
        );
      }
      return undefined;
    });

    await act(async () => {
      await result.current.replaceColumnsAndRecreateWebviews(() => {
        order.push("apply");
        useAppStore.getState().applyRestoredSettings({
          accounts: useAppStore.getState().accounts,
          columns: [makeColumn("new-1", 1)],
          globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
        });
      });
    });

    expect(order.indexOf("remove:old-1")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("remove:old-2")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("apply")).toBeGreaterThan(
      order.indexOf("remove:old-1"),
    );
    expect(order.indexOf("apply")).toBeGreaterThan(
      order.indexOf("remove:old-2"),
    );
    expect(order.indexOf("create:new-1")).toBeGreaterThan(
      order.indexOf("apply"),
    );
    expect(order).not.toContain("create:old-1");
  });

  it("置換の適用では設定の保存を発行しない", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    useAppStore.getState().beginRestore();

    await act(async () => {
      await result.current.replaceColumnsAndRecreateWebviews(() => {
        useAppStore.getState().applyRestoredSettings({
          accounts: useAppStore.getState().accounts,
          columns: [makeColumn("new-1", 1)],
          globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
        });
      });
    });
    useAppStore.getState().finishRestore();

    expect(
      mockInvoke.mock.calls.filter((c) => c[0] === "save_settings"),
    ).toHaveLength(0);
  });
});

describe("useColumns desktop hideColumnWebviews", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [makeColumn("col-1", 1), makeColumn("col-2", 2)],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  /** columnId ごとに最後の resize_column_webview 呼び出しの bounds を返す。 */
  function lastResizeBoundsById(): Record<string, { height: number }> {
    const result: Record<string, { height: number }> = {};
    for (const call of mockInvoke.mock.calls) {
      if (call[0] !== "resize_column_webview") continue;
      const bounds = (
        call[1] as { bounds: { columnId: string; height: number } }
      ).bounds;
      result[bounds.columnId] = bounds;
    }
    return result;
  }

  it("退避時に height を1へ圧縮せず、直近の columnBounds の高さを維持する", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef, 900);

    // columnBounds を実際の高さで確定させる
    await act(async () => {
      await result.current.recalculateAllBounds();
    });
    const heightBeforeHide = result.current.columnBounds["col-1"]?.height;
    expect(heightBeforeHide).toBeDefined();
    expect(heightBeforeHide).not.toBe(1);

    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.hideColumnWebviews();
    });

    const last = lastResizeBoundsById();
    // 退避後も height は 1px に圧縮されず、直近の columnBounds の高さのまま
    expect(last["col-1"]?.height).toBe(heightBeforeHide);
    expect(last["col-1"]?.height).not.toBe(1);
    expect(last["col-2"]?.height).not.toBe(1);
  });

  it("columnBounds に対象カラムのエントリが存在しない場合、フォールバック値は極小値(1など)にならない", async () => {
    const { result } = renderHook(() => useColumns());
    // recalculateAllBounds を呼ばないため columnBounds は空のまま
    expect(result.current.columnBounds).toEqual({});

    await act(async () => {
      await result.current.hideColumnWebviews();
    });

    const last = lastResizeBoundsById();
    expect(last["col-1"]?.height).toBeGreaterThan(1);
    expect(last["col-2"]?.height).toBeGreaterThan(1);
  });
});

describe("useColumns handleAddColumn", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(overrides: Partial<Column> & Pick<Column, "id">): Column {
    return {
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: 0,
      gridRow: 1,
      gridCol: 1,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  it("handleAddColumnはexternalカラムをアカウントなしでも処理する", async () => {
    const externalColumn = makeColumn({
      id: "col-external",
      pageType: "external",
      accountId: "col-external",
    });
    mockResolveColumnDataDirectory.mockImplementation(async (column) =>
      column.id === "col-external" ? "/data/external/col-external" : undefined,
    );
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleAddColumn(externalColumn);
    });

    const createCall = mockInvoke.mock.calls.find(
      (c) => c[0] === "create_column_webview",
    );
    expect(createCall).toBeDefined();
    expect(
      (createCall?.[1] as { args: { dataDirectory: string } }).args
        .dataDirectory,
    ).toBe("/data/external/col-external");
    expect(
      useAppStore.getState().columns.some((c) => c.id === "col-external"),
    ).toBe(true);
  });

  it("handleAddColumnは通常カラムでアカウントが見つからない場合は従来通りスキップされる", async () => {
    const orphanColumn = makeColumn({
      id: "col-orphan",
      accountId: "acc-missing",
    });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleAddColumn(orphanColumn);
    });

    expect(
      mockInvoke.mock.calls.filter((c) => c[0] === "create_column_webview"),
    ).toHaveLength(0);
    expect(
      useAppStore.getState().columns.some((c) => c.id === "col-orphan"),
    ).toBe(false);
  });

  it("カラム追加に成功すると真を返す（デスクトップ）", async () => {
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    let added: boolean | undefined;
    await act(async () => {
      added = await result.current.handleAddColumn(column);
    });

    expect(added).toBe(true);
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-new",
    ]);
  });

  it("データディレクトリを解決できないカラムを追加すると偽を返しカラムは追加されない", async () => {
    const orphanColumn = makeColumn({
      id: "col-orphan",
      accountId: "acc-missing",
    });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    let added: boolean | undefined;
    await act(async () => {
      added = await result.current.handleAddColumn(orphanColumn);
    });

    expect(added).toBe(false);
    expect(useAppStore.getState().columns).toEqual([]);
  });

  it("コンテナが未設定のときにカラムを追加すると偽を返しカラムは追加されない", async () => {
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());

    let added: boolean | undefined;
    await act(async () => {
      added = await result.current.handleAddColumn(column);
    });

    expect(added).toBe(false);
    expect(useAppStore.getState().columns).toEqual([]);
  });

  it("デスクトップでカラムを追加するとトップバーの高さを考慮した位置に作成される", async () => {
    useAppStore.setState({ topBarExpanded: true });
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleAddColumn(column);
    });

    const createCall = mockInvoke.mock.calls.find(
      (c) => c[0] === "create_column_webview",
    );
    expect(createCall).toBeDefined();
    // topBarExpanded: true のとき y は TopBar 展開高さ(64) + ヘッダー高さ(36) = 100
    expect((createCall?.[1] as { args: { y: number } }).args.y).toBe(100);
  });
});

describe("useColumns handleAddColumn mobile", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(overrides: Partial<Column> & Pick<Column, "id">): Column {
    return {
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: 0,
      gridRow: 1,
      gridCol: 1,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: true,
      profileApiSupported: false,
    });
  });

  it("モバイルでカラムを追加すると新しいカラムは画面外に作成される", async () => {
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleAddColumn(column);
    });

    const createCall = mockInvoke.mock.calls.find(
      (c) => c[0] === "create_column_webview",
    );
    expect(createCall).toBeDefined();
    expect((createCall?.[1] as { args: { x: number } }).args.x).toBe(
      OFFSCREEN.MOBILE_X,
    );
  });

  it("カラム追加に成功すると真を返す（モバイル）", async () => {
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    let added: boolean | undefined;
    await act(async () => {
      added = await result.current.handleAddColumn(column);
    });

    expect(added).toBe(true);
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-new",
    ]);
  });

  it("モバイルでアクティブなカラムが無いときにカラムを追加すると新カラムがアクティブになる", async () => {
    const column = makeColumn({ id: "col-new" });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    expect(result.current.activeColumnId).toBeNull();

    await act(async () => {
      await result.current.handleAddColumn(column);
    });

    expect(result.current.activeColumnId).toBe("col-new");
  });

  it("モバイルで別のカラムがアクティブなときにカラムを追加しても新カラムへ切り替わる", async () => {
    const existing = makeColumn({ id: "col-existing" });
    useAppStore.setState({ columns: [existing] });
    const column = makeColumn({ id: "col-new", order: 1, gridCol: 2 });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    await act(async () => {
      await result.current.setActiveColumn("col-existing");
    });
    expect(result.current.activeColumnId).toBe("col-existing");

    await act(async () => {
      await result.current.handleAddColumn(column);
    });

    expect(result.current.activeColumnId).toBe("col-new");
  });

  it("カラム追加が失敗したときはアクティブなカラムが変わらない", async () => {
    const existing = makeColumn({ id: "col-existing" });
    useAppStore.setState({ columns: [existing] });
    const column = makeColumn({ id: "col-new", order: 1, gridCol: 2 });
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    await act(async () => {
      await result.current.setActiveColumn("col-existing");
    });
    mockResolveColumnDataDirectory.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleAddColumn(column);
    });

    expect(result.current.activeColumnId).toBe("col-existing");
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual([
      "col-existing",
    ]);
  });
});

describe("useColumns desktop recreateColumnWebview", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [makeColumn("col-1", 1), makeColumn("col-2", 2)],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: true,
    });
  });

  it("デスクトップでカラムを作り直すとトップバーの高さを考慮した位置に作成される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateColumnWebview("col-1");
    });

    const createCall = mockInvoke.mock.calls.find(
      (c) =>
        c[0] === "create_column_webview" &&
        (c[1] as { args: { column: Column } }).args.column.id === "col-1",
    );
    expect(createCall).toBeDefined();
    // topBarExpanded: true のとき y は TopBar 展開高さ(64) + ヘッダー高さ(36) = 100
    expect((createCall?.[1] as { args: { y: number } }).args.y).toBe(100);
  });

  it("デスクトップでカラムを作り直すと作成後に全カラムの位置を再計算する", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.recreateColumnWebview("col-1");
    });

    // 再作成対象ではない col-2 が resize されていれば、作成後に
    // recalculateAllBounds が実行された証拠になる
    const col2Resize = mockInvoke.mock.calls.find(
      (c) =>
        c[0] === "resize_column_webview" &&
        (c[1] as { bounds: { columnId: string } }).bounds.columnId === "col-2",
    );
    expect(col2Resize).toBeDefined();
  });
});

describe("useColumns handleRemoveColumn external", () => {
  const directory = "/app/external_columns/column-col-external";
  const mockInvoke = vi.mocked(invoke);

  function makeColumn(overrides: Partial<Column> & Pick<Column, "id">): Column {
    return {
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: 0,
      gridRow: 1,
      gridCol: 1,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
      ...overrides,
    };
  }

  afterEach(() => {
    vi.mocked(platform).mockReturnValue("windows");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    mockDeleteExternalColumnData.mockResolvedValue({
      directory,
      outcome: "deleted",
    });
    useAppStore.setState({
      accounts: [],
      columns: [
        makeColumn({
          id: "col-external",
          pageType: "external",
          accountId: "col-external",
        }),
        makeColumn({ id: "col-home", pageType: "home", accountId: "acc-1" }),
      ],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  it("externalカラムを削除するとWebView破棄の後に保存先データも削除される", async () => {
    const { result } = renderHook(() => useColumns());

    await act(async () => {
      await result.current.handleRemoveColumn("col-external");
    });

    const removeIdx = mockInvoke.mock.calls.findIndex(
      (c) =>
        c[0] === "remove_column_webview" &&
        (c[1] as { columnId: string }).columnId === "col-external",
    );
    expect(removeIdx).toBeGreaterThanOrEqual(0);
    expect(mockDeleteExternalColumnData).toHaveBeenCalledWith("col-external");
    // WebView破棄呼び出しの後で保存先削除が呼ばれる（vi.fn の呼び出し順は
    // invocationCallOrder で全モック共通に比較できる）
    const removeCallOrder = mockInvoke.mock.invocationCallOrder[removeIdx];
    const deleteCallOrder =
      mockDeleteExternalColumnData.mock.invocationCallOrder[0];
    expect(deleteCallOrder).toBeGreaterThan(removeCallOrder);
  });

  it("external以外のカラムを削除しても保存先データ削除は呼ばれない", async () => {
    const { result } = renderHook(() => useColumns());

    await act(async () => {
      await result.current.handleRemoveColumn("col-home");
    });

    expect(mockDeleteExternalColumnData).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions,
    ).toEqual([]);
  });

  /** 外部カラムを閉じて、削除予定と、出た案内を返す */
  async function removeExternalColumn() {
    const notices: AccountNotice[] = [];
    renderHook(() =>
      useAccountNoticeReceiver((notice) => notices.push(notice)),
    );
    const { result } = renderHook(() => useColumns());
    await act(async () => {
      await result.current.handleRemoveColumn("col-external");
    });
    const { columns, globalSettings } = useAppStore.getState();
    expect(columns.map((c) => c.id)).toEqual(["col-home"]);
    return { pending: globalSettings.pendingDataDirectoryDeletions, notices };
  }

  it.each([
    ["deleted", []],
    ["mayReappear", [directory]],
    ["kept", []],
  ] as const)(
    "削除の結果が %s のときは案内を出さず、削除予定は %j になる",
    async (outcome, pending) => {
      mockDeleteExternalColumnData.mockResolvedValue({ directory, outcome });
      expect(await removeExternalColumn()).toEqual({ pending, notices: [] });
    },
  );

  it.each([
    ["windows", "columns:notice.removeFailedMessage"],
    // この起動で手放したフォルダは、Linux の設定画面からは再実行できない
    ["linux", "columns:notice.removeFailedRetryOnLaunchMessage"],
  ] as const)(
    "データを消せなかったときは削除予定に載せて案内する（%s）",
    async (name, message) => {
      // 描画の時点から Linux にすると、カラムの独立ウィンドウの処理まで動く
      mockDeleteExternalColumnData.mockImplementation(async () => {
        vi.mocked(platform).mockReturnValue(name);
        return { directory, outcome: "failed" };
      });
      expect(await removeExternalColumn()).toEqual({
        pending: [directory],
        notices: [
          {
            title: i18n.t("columns:notice.removeFailedTitle"),
            message: i18n.t(message),
          },
        ],
      });
    },
  );

  it("削除を頼めなかったときも案内する", async () => {
    mockDeleteExternalColumnData.mockRejectedValue("ipc error");
    expect((await removeExternalColumn()).notices).toHaveLength(1);
  });
});

describe("useColumns desktop handleMoveColumnGroup", () => {
  const mockInvoke = vi.mocked(invoke);

  // recalculateAllBounds は containerRef.current の clientHeight を読むため、
  // jsdom が計測しない値を固定した div を ref に差し込む。
  function attachContainer(ref: { current: HTMLDivElement | null }) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: 900,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(
    id: string,
    gridCol: number,
    gridRow = 1,
    order = gridCol - 1,
  ): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order,
      gridRow,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  function setColumns(columns: Column[]) {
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
      columns,
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  }

  function callsOf(command: string) {
    return mockInvoke.mock.calls.filter((call) => call[0] === command);
  }

  /** columnId ごとに最後の resize_column_webview 呼び出しの bounds を返す。 */
  function lastResizeBoundsById(): Record<string, { x: number }> {
    const result: Record<string, { x: number }> = {};
    for (const call of callsOf("resize_column_webview")) {
      const bounds = (call[1] as { bounds: { columnId: string; x: number } })
        .bounds;
      result[bounds.columnId] = bounds;
    }
    return result;
  }

  function gridColOf(id: string): number | undefined {
    return useAppStore.getState().columns.find((c) => c.id === id)?.gridCol;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    setColumns([
      makeColumn("col-1", 1),
      makeColumn("col-2", 2),
      makeColumn("col-3", 3),
    ]);
  });

  it("列グループを移動するとstoreのgridColが並び替え後の順序に更新される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleMoveColumnGroup(0, 2);
    });

    expect(gridColOf("col-2")).toBe(1);
    expect(gridColOf("col-3")).toBe(2);
    expect(gridColOf("col-1")).toBe(3);
  });

  it("列グループを移動するとorderも並び替え後の順序に正規化される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleMoveColumnGroup(0, 2);
    });

    const orderById = new Map(
      useAppStore.getState().columns.map((c) => [c.id, c.order]),
    );
    expect(orderById.get("col-2")).toBe(0);
    expect(orderById.get("col-3")).toBe(1);
    expect(orderById.get("col-1")).toBe(2);
  });

  it("列グループを移動すると並び替え後のカラム配置が永続化される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleMoveColumnGroup(0, 1);
    });

    const saves = callsOf("save_settings");
    expect(saves).toHaveLength(1);
    const saved = (saves[0][1] as { settings: { columns: Column[] } }).settings
      .columns;
    expect(saved.find((c) => c.id === "col-1")?.gridCol).toBe(2);
    expect(saved.find((c) => c.id === "col-2")?.gridCol).toBe(1);
  });

  it("列グループを移動するとカラムWebViewが並び替え後のx座標へ再配置される", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleMoveColumnGroup(0, 1);
    });

    const last = lastResizeBoundsById();
    // 移動前は col-1 が左端だったが、移動後は col-2 が左、col-1 がその右になる
    expect(last["col-2"].x).toBeLessThan(last["col-1"].x);
    expect(last["col-1"].x).toBeLessThan(last["col-3"].x);
  });

  it("縦積みの列を移動しても各カラムのgridRowは変わらず同じ列へ一緒に移動する", async () => {
    setColumns([
      makeColumn("col-1a", 1, 1, 0),
      makeColumn("col-1b", 1, 2, 1),
      makeColumn("col-2", 2, 1, 2),
    ]);
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);

    await act(async () => {
      await result.current.handleMoveColumnGroup(0, 1);
    });

    const byId = new Map(useAppStore.getState().columns.map((c) => [c.id, c]));
    expect(byId.get("col-1a")?.gridCol).toBe(2);
    expect(byId.get("col-1b")?.gridCol).toBe(2);
    expect(byId.get("col-2")?.gridCol).toBe(1);
    expect(byId.get("col-1a")?.gridRow).toBe(1);
    expect(byId.get("col-1b")?.gridRow).toBe(2);
    expect(byId.get("col-2")?.gridRow).toBe(1);
  });

  it("同一位置への移動ではstoreの更新も永続化もWebView再配置も行わない", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    const before = useAppStore.getState().columns;
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleMoveColumnGroup(1, 1);
    });

    expect(useAppStore.getState().columns).toBe(before);
    expect(callsOf("save_settings")).toHaveLength(0);
    expect(callsOf("resize_column_webview")).toHaveLength(0);
  });

  it("範囲外のインデックスでは何も更新されない", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    const before = useAppStore.getState().columns;
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.handleMoveColumnGroup(-1, 1);
      await result.current.handleMoveColumnGroup(0, 3);
    });

    expect(useAppStore.getState().columns).toBe(before);
    expect(callsOf("save_settings")).toHaveLength(0);
    expect(callsOf("resize_column_webview")).toHaveLength(0);
  });
});

describe("useColumns desktop recreateStaleColumns", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(
    ref: { current: HTMLDivElement | null },
    clientHeight = 900,
  ) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: clientHeight,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  // 現在のストアの設定で全カラムが構築済みの状態を作る
  function recordAllBuilt() {
    const { columns, globalSettings } = useAppStore.getState();
    for (const column of columns) {
      recordColumnBuild(
        column.id,
        columnBuildSignature(column, globalSettings),
      );
    }
  }

  function callsOf(command: string): string[] {
    return mockInvoke.mock.calls
      .filter((c) => c[0] === command)
      .map((c) => {
        const arg = c[1] as {
          columnId?: string;
          args?: { column: Column };
        };
        return arg.columnId ?? arg.args?.column.id ?? "";
      });
  }

  async function setup() {
    // 構築の通知でカラムを配置し直すため、描画の前に記録する
    recordAllBuilt();
    const rendered = renderHook(() => useColumns());
    attachContainer(rendered.result.current.containerRef);
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    return rendered;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetColumnBuildRegistry();
    mockInvoke.mockResolvedValue(undefined);
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: [makeColumn("col-a", 1), makeColumn("col-b", 2)],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: true,
    });
  });

  it("設定が変わったカラムだけが再構築される", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.getState().updateColumn("col-a", {
        settings: { ...DEFAULT_COLUMN_SETTINGS, blurImageEnabled: true },
      });
    });

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    expect(callsOf("remove_column_webview")).toEqual(["col-a"]);
    expect(callsOf("create_column_webview")).toEqual(["col-a"]);
  });

  it("全体設定の変更で埋め込み対象の項目が変わると全カラムが再構築される", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.setState({
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          hideAdEnabled: !DEFAULT_GLOBAL_SETTINGS.hideAdEnabled,
        },
      });
    });

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    expect(callsOf("remove_column_webview").sort()).toEqual(["col-a", "col-b"]);
    expect(callsOf("create_column_webview").sort()).toEqual(["col-a", "col-b"]);
  });

  it("拡大表示の設定を変更して保存するとカラムが読み込み直されて反映される", async () => {
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mediaPreviewEnabled: true,
      },
    });
    const { result } = await setup();
    const { result: handlers } = renderHook(() =>
      useSettingsApplyHandlers({
        handleUpdateColumn: vi.fn(),
        setSettingsColumnId: vi.fn(),
        updateGlobalSettings: useAppStore.getState().updateGlobalSettings,
        recreateColumnWebview: result.current.recreateColumnWebview,
        recreateStaleColumns: result.current.recreateStaleColumns,
      }),
    );

    await act(async () => {
      await handlers.current.handleApplyGlobalSettings({
        mediaPreviewEnabled: false,
      });
    });

    expect(useAppStore.getState().globalSettings.mediaPreviewEnabled).toBe(
      false,
    );
    expect(callsOf("remove_column_webview").sort()).toEqual(["col-a", "col-b"]);
    expect(callsOf("create_column_webview").sort()).toEqual(["col-a", "col-b"]);
  });

  it("拡大表示の最大サイズだけを変更して保存してもカラムは読み込み直されない", async () => {
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mediaPreviewEnabled: true,
        mediaPreviewMaxSize: "large",
        mediaPreviewWhileInactive: false,
        mediaPreviewSound: true,
      },
    });
    const { result } = await setup();
    const { result: handlers } = renderHook(() =>
      useSettingsApplyHandlers({
        handleUpdateColumn: vi.fn(),
        setSettingsColumnId: vi.fn(),
        updateGlobalSettings: useAppStore.getState().updateGlobalSettings,
        recreateColumnWebview: result.current.recreateColumnWebview,
        recreateStaleColumns: result.current.recreateStaleColumns,
      }),
    );

    await act(async () => {
      await handlers.current.handleApplyGlobalSettings({
        mediaPreviewMaxSize: "small",
      });
    });

    expect(useAppStore.getState().globalSettings.mediaPreviewMaxSize).toBe(
      "small",
    );
    expect(callsOf("remove_column_webview")).toEqual([]);
    expect(callsOf("create_column_webview")).toEqual([]);
  });

  it("埋め込みに無関係な全体設定だけ変えても再構築されない", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.setState({
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          theme: DEFAULT_GLOBAL_SETTINGS.theme === "dark" ? "light" : "dark",
        },
      });
    });

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    expect(callsOf("remove_column_webview")).toEqual([]);
    expect(callsOf("create_column_webview")).toEqual([]);
  });

  it("設定が古いカラムが無ければ何もしない", async () => {
    const { result } = await setup();

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("古いカラムが複数ある場合は前の再構築が完了してから次を開始する", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.setState({
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          hideAdEnabled: !DEFAULT_GLOBAL_SETTINGS.hideAdEnabled,
        },
      });
    });
    const events: string[] = [];
    let releaseCreateA: () => void = () => {};
    mockInvoke.mockImplementation(async (command, payload) => {
      const arg = payload as { columnId?: string; args?: { column: Column } };
      const id = arg?.columnId ?? arg?.args?.column.id;
      if (command === "remove_column_webview") events.push(`remove:${id}`);
      if (command === "create_column_webview") {
        events.push(`create:${id}`);
        if (id === "col-a") {
          await new Promise<void>((resolve) => {
            releaseCreateA = resolve;
          });
        }
        events.push(`created:${id}`);
      }
      return undefined;
    });

    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.recreateStaleColumns();
      await new Promise((r) => setTimeout(r, 20));
    });
    // col-a の作成が未完了の間は col-b に着手しない
    expect(events).toEqual(["remove:col-a", "create:col-a"]);

    await act(async () => {
      releaseCreateA();
      await done;
    });
    expect(events.indexOf("created:col-a")).toBeLessThan(
      events.indexOf("remove:col-b"),
    );
    expect(events).toContain("created:col-b");
  });

  it("ダイアログ表示中に再構築した場合は新しい WebView を退避する", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.getState().updateColumn("col-a", {
        settings: { ...DEFAULT_COLUMN_SETTINGS, blurImageEnabled: true },
      });
      result.current.setDialogOpen(true);
    });

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    const lastResizeX: Record<string, number> = {};
    for (const c of mockInvoke.mock.calls) {
      if (c[0] !== "resize_column_webview") continue;
      const b = (c[1] as { bounds: { columnId: string; x: number } }).bounds;
      lastResizeX[b.columnId] = b.x;
    }
    expect(lastResizeX["col-a"]).toBe(OFFSCREEN.DESKTOP_X);
    expect(lastResizeX["col-b"]).toBe(OFFSCREEN.DESKTOP_X);
  });

  it("ダイアログが開いていないときの再構築では退避しない", async () => {
    const { result } = await setup();
    act(() => {
      useAppStore.getState().updateColumn("col-a", {
        settings: { ...DEFAULT_COLUMN_SETTINGS, blurImageEnabled: true },
      });
    });

    await act(async () => {
      await result.current.recreateStaleColumns();
    });

    const offscreen = mockInvoke.mock.calls.filter(
      (c) =>
        c[0] === "resize_column_webview" &&
        (c[1] as { bounds: { x: number } }).bounds.x === OFFSCREEN.DESKTOP_X,
    );
    expect(offscreen).toEqual([]);
  });
});

describe("useColumns desktop 一斉読み込み（再認証・全 WebView 再読み込み・バックアップ復元）", () => {
  const mockInvoke = vi.mocked(invoke);

  function attachContainer(ref: { current: HTMLDivElement | null }) {
    const div = document.createElement("div");
    Object.defineProperty(div, "clientHeight", {
      value: 900,
      configurable: true,
    });
    ref.current = div;
  }

  function makeColumn(id: string, gridCol: number): Column {
    return {
      id,
      accountId: "acc-1",
      pageType: "home",
      homeTabName: "フォロー中",
      width: 350,
      order: gridCol - 1,
      gridRow: 1,
      gridCol,
      heightMode: "auto",
      settings: { ...DEFAULT_COLUMN_SETTINGS },
    };
  }

  const three = [
    makeColumn("col-1", 1),
    makeColumn("col-2", 2),
    makeColumn("col-3", 3),
  ];
  let creates: { id: string; at: number }[];
  let start: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    creates = [];
    mockResolveColumnDataDirectory.mockImplementation(
      async (column, accounts) =>
        accounts.find((a) => a.id === column.accountId)?.dataDirectory,
    );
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
      columns: three,
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function recordCreates() {
    start = Date.now();
    mockInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "create_column_webview") {
        creates.push({
          id: (args as { args: { column: Column } }).args.column.id,
          at: Date.now() - start,
        });
      }
      return undefined;
    });
  }

  it("全WebView再読み込みと再認証後は1秒間隔で1件ずつ作り直す", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    recordCreates();

    await act(async () => {
      const running = result.current.recreateAllWebviews();
      await vi.advanceTimersByTimeAsync(10_000);
      await running;
    });

    expect(creates).toEqual([
      { id: "col-1", at: 0 },
      { id: "col-2", at: 1000 },
      { id: "col-3", at: 2000 },
    ]);
  });

  it("バックアップ復元後は1秒間隔で1件ずつ作り直す", async () => {
    const { result } = renderHook(() => useColumns());
    attachContainer(result.current.containerRef);
    recordCreates();

    await act(async () => {
      const running = result.current.replaceColumnsAndRecreateWebviews(() => {
        useAppStore.getState().applyRestoredSettings({
          accounts: useAppStore.getState().accounts,
          columns: [makeColumn("new-1", 1), makeColumn("new-2", 2)],
          globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
        });
      });
      await vi.advanceTimersByTimeAsync(10_000);
      await running;
    });

    expect(creates).toEqual([
      { id: "new-1", at: 0 },
      { id: "new-2", at: 1000 },
    ]);
  });

  describe("一斉作成の途中で次の全再生成が要求されたとき", () => {
    /** 実際の WebView と同じく、同じ ID の二重作成を拒否する。呼び出しの記録も残す */
    function simulateWebviews() {
      const alive = new Map<string, Column>();
      const calls: string[] = [];
      mockInvoke.mockImplementation(async (cmd, args) => {
        if (cmd === "create_column_webview") {
          const { column } = (args as { args: { column: Column } }).args;
          calls.push(`create ${column.id}`);
          if (alive.has(column.id)) {
            throw new Error(
              `a webview with label \`column-${column.id}\` already exists`,
            );
          }
          alive.set(column.id, column);
        }
        if (cmd === "remove_column_webview") {
          const { columnId } = args as { columnId: string };
          calls.push(`remove ${columnId}`);
          alive.delete(columnId);
        }
        return undefined;
      });
      return { alive, calls };
    }

    const presetColumns = three.map((c) => ({
      ...c,
      settings: { ...c.settings, customCSS: "preset" },
    }));

    function setup() {
      resetColumnBuildRegistry();
      resetColumnRebuildQueue();
      useAppStore.setState({
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          presets: [{ id: "p1", name: "P1", columns: presetColumns }],
        },
      });
      const { result } = renderHook(() => useColumns());
      attachContainer(result.current.containerRef);
      return result;
    }

    it("途中でプリセットを読み込むと同じIDのカラムもすべてプリセット側の設定で作られる", async () => {
      const result = setup();
      const { alive, calls } = simulateWebviews();

      await act(async () => {
        const startup = result.current.restoreColumns(32);
        await vi.advanceTimersByTimeAsync(500);
        const preset = result.current.loadPresetAndRecreateWebviews("p1");
        await vi.advanceTimersByTimeAsync(10_000);
        await Promise.all([startup, preset]);
      });

      expect([...alive.keys()]).toEqual(["col-1", "col-2", "col-3"]);
      expect([...alive.values()].map((c) => c.settings.customCSS)).toEqual([
        "preset",
        "preset",
        "preset",
      ]);
      // 古い作成は 1 件で打ち切られ、破棄の後に各カラムが 1 回ずつ作られる
      expect(calls).toEqual([
        "create col-1",
        "remove col-1",
        "remove col-2",
        "remove col-3",
        "create col-1",
        "create col-2",
        "create col-3",
      ]);
    });

    it("起動時の復元が追い越されたら後の全再生成が終わるまで復元の完了にしない", async () => {
      const result = setup();
      const { alive } = simulateWebviews();
      let aliveAtRestored: number | null = null;

      await act(async () => {
        const startup = result.current.restoreColumns(32).then(() => {
          aliveAtRestored = alive.size;
        });
        await vi.advanceTimersByTimeAsync(500);
        const reload = result.current.recreateAllWebviews();
        await vi.advanceTimersByTimeAsync(10_000);
        await Promise.all([startup, reload]);
      });

      expect(aliveAtRestored).toBe(3);
    });

    it("待機中に追い越されたプリセットの読み込みも内容は反映される", async () => {
      const result = setup();
      const { alive } = simulateWebviews();

      await act(async () => {
        const running = [
          result.current.recreateAllWebviews(),
          result.current.loadPresetAndRecreateWebviews("p1"),
          result.current.recreateAllWebviews(),
        ];
        await vi.advanceTimersByTimeAsync(10_000);
        await Promise.all(running);
      });

      expect(useAppStore.getState().columns[0].settings.customCSS).toBe(
        "preset",
      );
      expect([...alive.values()].map((c) => c.settings.customCSS)).toEqual([
        "preset",
        "preset",
        "preset",
      ]);
    });

    it("モバイルでも作り直しは並走せず、待機中に追い越された作成は省かれる", async () => {
      const result = setup();
      useAppStore.setState({ isMobile: true });
      const { alive, calls } = simulateWebviews();

      await act(async () => {
        const running = [
          result.current.recreateAllWebviews(),
          result.current.recreateAllWebviews(),
          result.current.loadPresetAndRecreateWebviews("p1"),
        ];
        await vi.advanceTimersByTimeAsync(20_000);
        await Promise.all(running);
      });

      // 先の 2 つは作り始める前に追い越されるので、最後の 1 つだけが作成する
      const creates = calls.filter((c) => c.startsWith("create"));
      expect(creates).toHaveLength(3);
      expect([...alive.values()].map((c) => c.settings.customCSS)).toEqual([
        "preset",
        "preset",
        "preset",
      ]);
    });

    it("バックアップの置換が失敗しても次の全再生成は実行される", async () => {
      const result = setup();
      const { alive } = simulateWebviews();

      await act(async () => {
        const failed = result.current.replaceColumnsAndRecreateWebviews(() => {
          throw new Error("boom");
        });
        const failure = expect(failed).rejects.toThrow("boom");
        const next = result.current.recreateAllWebviews();
        await vi.advanceTimersByTimeAsync(10_000);
        await Promise.all([failure, next]);
      });

      expect(alive.size).toBe(3);
    });

    it("一斉作成の途中で設定を変えたカラムは順番が来た時点の設定で作られる", async () => {
      const result = setup();
      const { alive } = simulateWebviews();

      await act(async () => {
        const startup = result.current.restoreColumns(32);
        await vi.advanceTimersByTimeAsync(500);
        result.current.handleUpdateColumn("col-3", {
          settings: { ...three[2].settings, customCSS: "changed" },
        });
        await vi.advanceTimersByTimeAsync(10_000);
        await startup;
      });

      expect(alive.get("col-3")?.settings.customCSS).toBe("changed");
    });
  });
});
