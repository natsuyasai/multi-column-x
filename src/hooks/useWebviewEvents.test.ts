import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import i18n from "@/i18n";
import { clearColumnBuild, recordColumnBuild } from "@/lib/columnBuildRegistry";
import {
  clearColumnLost,
  markColumnLost,
  isColumnLost,
  resetLostColumnRegistry,
} from "@/lib/lostColumnRegistry";
import { containsJapanese } from "@/test-utils/japanese";
import { IPC_EVENTS, WEBVIEW_SCRIPTS } from "../constants/ipc";
import { autoReloadScheduler } from "../services/autoReloadScheduler";
import { useAppStore } from "../store/useAppStore";
import { useAutoReloadStore } from "../store/useAutoReloadStore";
import { useColumnSuspendStore } from "../store/useColumnSuspendStore";
import { DEFAULT_COLUMN_SETTINGS, getColumnLabel } from "../types";
import type { Column } from "../types";
import {
  __resetNotificationPermissionCacheForTests,
  pickOfficialSettingsTargetColumn,
  useApiRateLimitReports,
  useColumnCrashRecovery,
  useColumnFocusClearsUnread,
  useNewPostsNotification,
  useOfficialSettingsBroadcast,
  useOfficialSettingsPopupReload,
  useTimelineResponseReports,
  useWebviewScrollRelay,
} from "./useWebviewEvents";

type ListenCallback = (event: { payload: unknown }) => void;
const capturedCallbacks = new Map<string, ListenCallback>();
const mockUnlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, cb: ListenCallback) => {
    capturedCallbacks.set(event, cb);
    return Promise.resolve(mockUnlisten);
  }),
}));

const isPermissionGrantedMock = vi.fn<() => Promise<boolean>>();
const requestPermissionMock = vi.fn<() => Promise<NotificationPermission>>();
const sendNotificationMock = vi.fn();

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: (...args: []) => isPermissionGrantedMock(...args),
  requestPermission: (...args: []) => requestPermissionMock(...args),
  sendNotification: (...args: [unknown]) => sendNotificationMock(...args),
}));

const evalInColumnMock = vi.fn();
vi.mock("../services/columnWebview", () => ({
  evalInColumn: (...args: [string, string]) => evalInColumnMock(...args),
}));

const wakeAndWaitMock = vi.fn<(columnId: string) => Promise<boolean>>();
vi.mock("../services/columnSuspender", () => ({
  wakeColumnAndWaitForPage: (columnId: string) => wakeAndWaitMock(columnId),
}));

vi.mock("../services/autoReloadScheduler", () => ({
  autoReloadScheduler: {
    resetColumn: vi.fn(),
    ingestTimelineResponse: vi.fn(),
  },
}));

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

describe("useWebviewScrollRelay", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
  });

  it("webview-scroll イベントの payload 分だけ scrollLeft を進める", async () => {
    const el = { scrollLeft: 10 } as HTMLDivElement;
    const ref = { current: el };
    renderHook(() => useWebviewScrollRelay(ref));
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_SCROLL)?.({ payload: 120 });
    });
    expect(el.scrollLeft).toBe(130);
  });

  it("ref が未設定でもエラーにならない", async () => {
    const ref = { current: null };
    renderHook(() => useWebviewScrollRelay(ref));
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_SCROLL)?.({ payload: 120 });
    });
  });
});

describe("useColumnCrashRecovery", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function emitCrash(columnId: string) {
    capturedCallbacks.get(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED)?.({
      payload: columnId,
    });
  }

  it("クラッシュイベントの columnId で再生成を呼ぶ", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledWith("col-1");
  });

  it("同一カラムのクールダウン中の連続クラッシュは無視する（クラッシュループ防止）", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(1);
  });

  it("クールダウン経過後は再度再生成する", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(10000);
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(2);
  });

  it("別カラムのクラッシュはクールダウンと独立して再生成する", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      emitCrash("col-2");
      // 作り直しは 1 秒間隔で 1 件ずつ行う
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(recreate).toHaveBeenCalledWith("col-1");
    expect(recreate).toHaveBeenCalledWith("col-2");
    expect(recreate).toHaveBeenCalledTimes(2);
  });

  it("連続再生成が上限に達したら自動復旧を諦める", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      vi.setSystemTime(0);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(6000);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(12000);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(18000);
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(3);
  });

  it("上限到達後も安定稼働時間が経過すれば再度復旧する", async () => {
    const recreate = vi.fn();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      vi.setSystemTime(0);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(6000);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(12000);
      emitCrash("col-1");
    });
    await act(async () => {
      vi.setSystemTime(18000);
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(3);

    await act(async () => {
      vi.setSystemTime(72000);
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(4);
  });
});

describe("useColumnCrashRecovery（Android の再クラッシュと保留）", () => {
  let visibility: "visible" | "hidden" = "visible";

  function setVisibility(next: "visible" | "hidden") {
    visibility = next;
    document.dispatchEvent(new Event("visibilitychange"));
  }

  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    resetLostColumnRegistry();
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    useAppStore.setState({ isMobile: true });
  });

  afterEach(() => {
    useAppStore.setState({ isMobile: false });
    vi.useRealTimers();
    // jsdom 既定の getter に戻す
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  // 実装の再作成は削除で失われた記録を消すため、同じ振る舞いのモックにする
  function makeRecreate() {
    return vi.fn((columnId: string) => {
      clearColumnLost(columnId);
    });
  }

  function emitCrash(columnId: string) {
    capturedCallbacks.get(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED)?.({
      payload: columnId,
    });
  }

  it("作り直した直後にまた落ちたカラムは待ち時間の後に1回だけ作り直される", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
      vi.advanceTimersByTime(2000);
    });
    // 待ち時間（5 秒）が明ける前はそのまま
    expect(recreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(recreate).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(2);
  });

  it("Linux では作り直した直後の再クラッシュを待ち時間が明けても作り直さない", async () => {
    useAppStore.setState({ isMobile: false });
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(1);
    expect(isColumnLost("col-1")).toBe(false);
  });

  it("同じカラムが続けて落ちるとき自動の作り直しは上限で止まり、予約もしない", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    for (const t of [0, 6000, 12000]) {
      await act(async () => {
        vi.setSystemTime(t);
        emitCrash("col-1");
      });
    }
    expect(recreate).toHaveBeenCalledTimes(3);

    await act(async () => {
      vi.setSystemTime(13000);
      emitCrash("col-1");
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(3);
  });

  it("上限で止まったカラムは WebView を失った状態として記録される", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    for (const t of [0, 6000, 12000, 18000]) {
      await act(async () => {
        vi.setSystemTime(t);
        emitCrash("col-1");
      });
    }
    expect(recreate).toHaveBeenCalledTimes(3);
    expect(isColumnLost("col-1")).toBe(true);
  });

  it("待ち時間中に利用者が再読み込みしたカラムは待ち時間の後に重ねて作り直されない", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(1);

    // 利用者の再読み込み（作り直しで失われた記録が消える）
    await act(async () => {
      recreate("col-1");
    });
    expect(recreate).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(2);
  });

  it("待ち時間中に削除されたカラムは待ち時間の後に作り直されない", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
    });
    await act(async () => {
      clearColumnLost("col-1");
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(1);
  });

  it("待ち時間がバックグラウンドで明けたカラムは前面に戻ったときに1回だけ作り直される", async () => {
    const recreate = makeRecreate();
    renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
      setVisibility("hidden");
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      setVisibility("visible");
    });
    expect(recreate).toHaveBeenCalledTimes(2);

    await act(async () => {
      setVisibility("hidden");
      setVisibility("visible");
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(2);
  });

  it("アンマウントすると予約した作り直しは行われない", async () => {
    const recreate = makeRecreate();
    const { unmount } = renderHook(() => useColumnCrashRecovery(recreate));
    await act(async () => {
      emitCrash("col-1");
      vi.advanceTimersByTime(1000);
      emitCrash("col-1");
    });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(30000);
    });
    expect(recreate).toHaveBeenCalledTimes(1);
  });

  it("選択中のカラムを切り替えても作り直しの回数は引き継がれる", async () => {
    const first = makeRecreate();
    const second = makeRecreate();
    const { rerender } = renderHook(({ fn }) => useColumnCrashRecovery(fn), {
      initialProps: { fn: first },
    });
    for (const t of [0, 6000, 12000]) {
      await act(async () => {
        vi.setSystemTime(t);
        emitCrash("col-1");
      });
    }
    expect(first).toHaveBeenCalledTimes(3);

    rerender({ fn: second });

    await act(async () => {
      vi.setSystemTime(18000);
      emitCrash("col-1");
    });
    expect(first).toHaveBeenCalledTimes(3);
    expect(second).not.toHaveBeenCalled();
  });
});

describe("useColumnCrashRecovery（複数カラムの同時の異常終了）", () => {
  let visibility: "visible" | "hidden";
  let started: { id: string; at: number }[];
  const recreate = vi.fn(async (columnId: string) => {
    clearColumnLost(columnId);
    started.push({ id: columnId, at: Date.now() });
  });

  beforeEach(() => {
    capturedCallbacks.clear();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    resetLostColumnRegistry();
    recreate.mockClear();
    started = [];
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    useAppStore.setState({ isMobile: true });
    useAutoReloadStore.getState().setVisibleColumnIds(new Set(["c"]));
  });

  afterEach(() => {
    useAppStore.setState({ isMobile: false });
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    vi.useRealTimers();
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  async function crash(...ids: string[]) {
    await act(async () => {
      for (const id of ids) {
        capturedCallbacks.get(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED)?.({
          payload: id,
        });
      }
    });
  }
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("表示中のカラムを先に、1秒間隔で1件ずつ作り直す", async () => {
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("a", "b", "c");
    await advance(5000);
    expect(started).toEqual([
      { id: "c", at: 0 },
      { id: "a", at: 1000 },
      { id: "b", at: 2000 },
    ]);
  });

  it("表示中でないカラムだけが落ちたときも作り直す", async () => {
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("a");
    await advance(500);
    expect(started.map((s) => s.id)).toEqual(["a"]);
  });

  it("前の作り直しが終わるまで次を始めない", async () => {
    let finish: () => void = () => {};
    recreate.mockImplementationOnce(async (columnId) => {
      started.push({ id: columnId, at: Date.now() });
      await new Promise<void>((resolve) => (finish = resolve));
    });
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a");
    await advance(3000);
    expect(started.map((s) => s.id)).toEqual(["c"]);
    finish();
    await advance(0);
    expect(started.map((s) => s.id)).toEqual(["c", "a"]);
  });

  it("作り直しが失敗しても次のカラムを作り直す", async () => {
    recreate.mockImplementationOnce(async () => {
      throw new Error("失敗");
    });
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a");
    await advance(1000);
    expect(started.map((s) => s.id)).toEqual(["a"]);
  });

  it("順番を待つ間に手動で作り直された・削除されたカラムは飛ばす", async () => {
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a", "b");
    clearColumnLost("a");
    await advance(5000);
    expect(started.map((s) => s.id)).toEqual(["c", "b"]);
  });

  it("デスクトップでも順番を待つ間に作り直されたカラムは飛ばす", async () => {
    useAppStore.setState({ isMobile: false });
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a", "b");
    clearColumnBuild("a");
    recordColumnBuild("a", "署名");
    await advance(5000);
    expect(started.map((s) => s.id)).toEqual(["c", "b"]);
  });

  it("順番を待つカラムの通知が重なっても1回だけ作り直す", async () => {
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a", "a");
    await advance(5000);
    expect(started.map((s) => s.id)).toEqual(["c", "a"]);
  });

  it("モバイルで背面に回ったら残りを止め、前面に戻ってから続ける", async () => {
    renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a");
    visibility = "hidden";
    await advance(5000);
    expect(started.map((s) => s.id)).toEqual(["c"]);
    visibility = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(200);
    expect(started.map((s) => s.id)).toEqual(["c", "a"]);
  });

  it("アンマウントすると順番を待つカラムは作り直されない", async () => {
    const { unmount } = renderHook(() => useColumnCrashRecovery(recreate));
    await crash("c", "a");
    unmount();
    await advance(5000);
    expect(started.map((s) => s.id)).toEqual(["c"]);
  });
});

describe("useColumnFocusClearsUnread", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
  });

  function emitFocus(columnId: string) {
    capturedCallbacks.get(IPC_EVENTS.COLUMN_WEBVIEW_FOCUSED)?.({
      payload: columnId,
    });
  }

  it("column-webview-focusedイベント受信時payloadのcolumnIdでclearUnreadCountを呼ぶ", async () => {
    const clearUnreadCount = vi.fn();
    renderHook(() => useColumnFocusClearsUnread(clearUnreadCount));
    await act(async () => {
      emitFocus("col-1");
    });
    expect(clearUnreadCount).toHaveBeenCalledWith("col-1");
  });

  it("異なるcolumnIdのイベントが複数回来た場合それぞれ正しいcolumnIdで呼ばれる", async () => {
    const clearUnreadCount = vi.fn();
    renderHook(() => useColumnFocusClearsUnread(clearUnreadCount));
    await act(async () => {
      emitFocus("col-1");
      emitFocus("col-2");
    });
    expect(clearUnreadCount).toHaveBeenCalledWith("col-1");
    expect(clearUnreadCount).toHaveBeenCalledWith("col-2");
    expect(clearUnreadCount).toHaveBeenCalledTimes(2);
  });
});

describe("useNewPostsNotification", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    isPermissionGrantedMock.mockReset();
    requestPermissionMock.mockReset();
    sendNotificationMock.mockReset();
    __resetNotificationPermissionCacheForTests();
    useAppStore.setState({ columns: [makeColumn({ id: "col-1" })] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function emitNewPosts(label: string, count: number) {
    capturedCallbacks.get(IPC_EVENTS.WEBVIEW_NEW_POSTS_COUNT)?.({
      payload: { label, count },
    });
  }

  function setNotificationColumn() {
    useAppStore.setState({
      columns: [
        makeColumn({
          id: "col-1",
          pageType: "notifications",
          settings: {
            ...DEFAULT_COLUMN_SETTINGS,
            autoReloadEnabled: true,
            desktopNotifyEnabled: true,
          },
        }),
      ],
    });
  }

  it("通知がオンで保存された投稿カラムに新着があっても通知と未読バッジは出ない", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    useAppStore.setState({
      columns: [
        makeColumn({
          id: "col-1",
          pageType: "compose",
          settings: {
            ...DEFAULT_COLUMN_SETTINGS,
            autoReloadEnabled: true,
            desktopNotifyEnabled: true,
          },
        }),
      ],
    });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 3);
    });
    expect(setUnreadCount).not.toHaveBeenCalled();
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("label から column- プレフィックスを除いた columnId で setUnreadCount を呼ぶ", async () => {
    isPermissionGrantedMock.mockResolvedValue(false);
    requestPermissionMock.mockResolvedValue("denied");
    useAppStore.setState({
      columns: [
        makeColumn({
          id: "col-1",
          settings: { ...DEFAULT_COLUMN_SETTINGS, desktopNotifyEnabled: true },
        }),
      ],
    });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 3);
    });
    expect(setUnreadCount).toHaveBeenCalledWith("col-1", 3);
  });

  it("新着があるとsendNotificationが呼ばれて本文にカラム名が含まれる", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      pageType: "notifications",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    const expectedColumnName = getColumnLabel(col, i18n.t);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining(expectedColumnName),
      }),
    );
    expect(requestPermissionMock).not.toHaveBeenCalled();
  });

  it("未許可の場合はrequestPermissionを呼び、許可されればsendNotificationを呼ぶ（本文にカラム名が含まれる）", async () => {
    isPermissionGrantedMock.mockResolvedValue(false);
    requestPermissionMock.mockResolvedValue("granted");
    const col = makeColumn({
      id: "col-1",
      pageType: "notifications",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    expect(requestPermissionMock).toHaveBeenCalled();
    const expectedColumnName = getColumnLabel(col, i18n.t);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining(expectedColumnName),
      }),
    );
  });

  it("権限が拒否された場合は通知しない", async () => {
    isPermissionGrantedMock.mockResolvedValue(false);
    requestPermissionMock.mockResolvedValue("denied");
    setNotificationColumn();
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 5);
    });
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("拒否された後に再度新着が来てもrequestPermissionは再度呼ばれない", async () => {
    isPermissionGrantedMock.mockResolvedValue(false);
    requestPermissionMock.mockResolvedValue("denied");
    setNotificationColumn();
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    await act(async () => {
      emitNewPosts("column-col-1", 2);
    });
    expect(requestPermissionMock).toHaveBeenCalledTimes(1);
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("desktopNotifyEnabledが無効なカラム（デフォルト設定）はバッジも通知も送らない", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 5);
    });
    expect(setUnreadCount).not.toHaveBeenCalled();
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("count が 0 のときは通知を送らない", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    setNotificationColumn();
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 0);
    });
    expect(setUnreadCount).toHaveBeenCalledWith("col-1", 0);
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("desktopNotifyEnabledが有効なカラムは通知される（本文にカラム名が含まれる）", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      pageType: "search",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    const expectedColumnName = getColumnLabel(col, i18n.t);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining(expectedColumnName),
      }),
    );
  });

  it("desktopNotifyEnabledが無効なカラムはバッジも通知も更新されない", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    useAppStore.setState({
      columns: [
        makeColumn({
          id: "col-1",
          pageType: "search",
          settings: {
            ...DEFAULT_COLUMN_SETTINGS,
            autoReloadEnabled: true,
            desktopNotifyEnabled: false,
          },
        }),
      ],
    });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 2);
    });
    expect(setUnreadCount).not.toHaveBeenCalled();
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("notificationsカラムでもdesktopNotifyEnabledが無効ならバッジも通知も更新されない", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      pageType: "notifications",
      settings: { ...DEFAULT_COLUMN_SETTINGS, autoReloadEnabled: true },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    expect(setUnreadCount).not.toHaveBeenCalled();
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("notificationsカラムでdesktopNotifyEnabledが有効なら通知される（本文にカラム名が含まれる）", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      pageType: "notifications",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    const expectedColumnName = getColumnLabel(col, i18n.t);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining(expectedColumnName),
      }),
    );
  });

  it("カラムにlabelが設定されている場合、通知本文にそのlabelが含まれる", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      label: "My Custom Column",
      pageType: "home",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining("My Custom Column"),
      }),
    );
  });

  it("カラムにlabelが設定されていない場合、通知本文にページタイプラベルが含まれる", async () => {
    isPermissionGrantedMock.mockResolvedValue(true);
    const col = makeColumn({
      id: "col-1",
      pageType: "notifications",
      settings: {
        ...DEFAULT_COLUMN_SETTINGS,
        autoReloadEnabled: true,
        desktopNotifyEnabled: true,
      },
    });
    useAppStore.setState({ columns: [col] });
    const setUnreadCount = vi.fn();
    renderHook(() => useNewPostsNotification(setUnreadCount));
    await act(async () => {
      emitNewPosts("column-col-1", 1);
    });
    // notifications ページタイプのラベルは "通知"
    expect(sendNotificationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "新着通知",
        body: expect.stringContaining("通知"),
      }),
    );
  });
});

describe("useApiRateLimitReports", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function emitRateLimit(
    label: string,
    bucketKey: string,
    limit: number,
    remaining: number,
    reset: number,
    accountId: string | null,
  ) {
    capturedCallbacks.get(IPC_EVENTS.WEBVIEW_API_RATE_LIMIT)?.({
      payload: { label, bucketKey, limit, remaining, reset, accountId },
    });
  }

  it("payloadのaccountIdでsetApiRateLimitが呼ばれる", async () => {
    const setApiRateLimit = vi.fn();
    vi.setSystemTime(1700000000000);
    renderHook(() => useApiRateLimitReports(setApiRateLimit));
    await act(async () => {
      emitRateLimit(
        "column-col-1",
        "home_timeline",
        500,
        100,
        1700000000,
        "acc-1",
      );
    });
    expect(setApiRateLimit).toHaveBeenCalledWith("acc-1", {
      bucketKey: "home_timeline",
      limit: 500,
      remaining: 100,
      reset: 1700000000,
      updatedAt: 1700000000000,
    });
  });

  it("常駐コンポーズ由来のlabelでもpayloadのaccountIdでsetApiRateLimitが呼ばれる", async () => {
    const setApiRateLimit = vi.fn();
    vi.setSystemTime(1700000000000);
    renderHook(() => useApiRateLimitReports(setApiRateLimit));
    await act(async () => {
      emitRateLimit(
        "compose-xxxx",
        "create_tweet",
        150,
        50,
        1700000000,
        "acc-2",
      );
    });
    expect(setApiRateLimit).toHaveBeenCalledWith("acc-2", {
      bucketKey: "create_tweet",
      limit: 150,
      remaining: 50,
      reset: 1700000000,
      updatedAt: 1700000000000,
    });
  });

  it("payloadのaccountIdがnullの場合はsetApiRateLimitが呼ばれない", async () => {
    const setApiRateLimit = vi.fn();
    renderHook(() => useApiRateLimitReports(setApiRateLimit));
    await act(async () => {
      emitRateLimit(
        "column-non-existent",
        "home_timeline",
        500,
        100,
        1700000000,
        null,
      );
    });
    expect(setApiRateLimit).not.toHaveBeenCalled();
  });
});

describe("useTimelineResponseReports", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    vi.mocked(autoReloadScheduler.ingestTimelineResponse).mockClear();
  });

  function emitTimelineResponse(payload: Record<string, unknown>) {
    capturedCallbacks.get(IPC_EVENTS.WEBVIEW_TIMELINE_RESPONSE)?.({ payload });
  }

  it("イベントを受けるとpayloadのaccountIdでスケジューラへ応答を渡す", async () => {
    renderHook(() => useTimelineResponseReports());
    await act(async () => {
      emitTimelineResponse({
        label: "column-col-1",
        accountId: "acc-1",
        status: 429,
        limit: null,
        remaining: null,
        reset: null,
      });
    });
    expect(autoReloadScheduler.ingestTimelineResponse).toHaveBeenCalledWith(
      "acc-1",
      { status: 429, limit: null, remaining: null, reset: null },
    );
  });

  it("レート制限の値もそのままスケジューラへ渡す", async () => {
    renderHook(() => useTimelineResponseReports());
    await act(async () => {
      emitTimelineResponse({
        label: "column-col-1",
        accountId: "acc-1",
        status: 200,
        limit: 500,
        remaining: 10,
        reset: 1700000000,
      });
    });
    expect(autoReloadScheduler.ingestTimelineResponse).toHaveBeenCalledWith(
      "acc-1",
      { status: 200, limit: 500, remaining: 10, reset: 1700000000 },
    );
  });

  it("payloadのaccountIdがnullの場合はスケジューラへ渡さない", async () => {
    renderHook(() => useTimelineResponseReports());
    await act(async () => {
      emitTimelineResponse({
        label: "column-non-existent",
        accountId: null,
        status: 429,
      });
    });
    expect(autoReloadScheduler.ingestTimelineResponse).not.toHaveBeenCalled();
  });

  it("アプリ設定のAPIレート制限モニターが無効でもスケジューラへ渡す", async () => {
    const before = useAppStore.getState().globalSettings;
    useAppStore.setState({
      globalSettings: { ...before, apiRateLimitMonitorEnabled: false },
    });
    try {
      renderHook(() => useTimelineResponseReports());
      await act(async () => {
        emitTimelineResponse({
          label: "column-col-1",
          accountId: "acc-1",
          status: 403,
        });
      });
      expect(autoReloadScheduler.ingestTimelineResponse).toHaveBeenCalledTimes(
        1,
      );
    } finally {
      useAppStore.setState({ globalSettings: before });
    }
  });
});

describe("pickOfficialSettingsTargetColumn", () => {
  it("投稿カラムや外部サイトのカラムしか無いアカウントには配布しない", () => {
    const columns: Column[] = [
      makeColumn({ id: "col-1", accountId: "acc-1", pageType: "compose" }),
      makeColumn({ id: "col-2", accountId: "acc-1", pageType: "external" }),
    ];
    expect(pickOfficialSettingsTargetColumn(columns, "acc-1")).toBeUndefined();
  });

  it("通常のカラムがあるアカウントにはそのカラムへ配布する", () => {
    const columns: Column[] = [
      makeColumn({ id: "col-1", accountId: "acc-1", pageType: "compose" }),
      makeColumn({ id: "col-2", accountId: "acc-1", pageType: "home" }),
    ];
    expect(pickOfficialSettingsTargetColumn(columns, "acc-1")?.id).toBe(
      "col-2",
    );
  });
});

describe("useOfficialSettingsBroadcast", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    evalInColumnMock.mockReset();
    vi.mocked(autoReloadScheduler.resetColumn).mockClear();
  });

  it("公式設定の配布元のカラムは設定が古くなっていても再構築されず再読み込みされる", async () => {
    recordColumnBuild("col-1", "古い署名");
    markColumnLost("col-1");
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot: "{}" },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
  });

  it("公式設定の配布後の更新を行うと配布元のカラムの次の自動更新までの待ち時間が決め直される", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot: "{}" },
      });
    });
    expect(autoReloadScheduler.resetColumn).toHaveBeenCalledWith("col-1");
  });

  it("正常系: 2アカウント(acc-1, acc-2)がそれぞれ1カラムずつ持つ状態で、acc-1からのスナップショット受信時、acc-2の代表カラムに applyOfficialSettingsSnapshot の結果がevalInColumnで実行されること", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "blue" },
      nightMode: "0",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledTimes(2);
    // acc-1 (source): SCROLL_TOP_AND_RELOAD
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
    // acc-2: applyOfficialSettingsSnapshot (contains "incoming" variable which is in that script)
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-2",
      expect.stringContaining("incoming"),
    );
  });

  it("配布元(sourceAccountId)自身のカラムには applyOfficialSettingsSnapshot ではなく先頭へ戻して更新するスクリプトが実行されること", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "blue" },
      nightMode: "0",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledTimes(1);
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
  });

  it("compose/external カラムを除外し、通常のカラムを優先して選ぶこと(あるアカウントが home カラムと compose カラムの両方を持つ場合、home カラムへ配布されること)", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({
          id: "col-2",
          accountId: "acc-2",
          pageType: "compose",
          order: 0,
        }),
        makeColumn({
          id: "col-3",
          accountId: "acc-2",
          pageType: "home",
          order: 1,
        }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "red" },
      nightMode: "1",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledTimes(2);
    // acc-1 (source): SCROLL_TOP_AND_RELOAD
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
    // acc-2: should prefer home column (col-3) over compose column (col-2)
    expect(evalInColumnMock).toHaveBeenCalledWith("col-3", expect.any(String));
  });

  it("投稿カラムしか持たないアカウントには配布されないこと", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "compose" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "green" },
      nightMode: "2",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    // acc-1 (source): SCROLL_TOP_AND_RELOAD のみ。acc-2 は投稿カラムしか無いため配布されない。
    expect(evalInColumnMock).toHaveBeenCalledTimes(1);
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
  });

  it("外部サイトのカラムしか持たないアカウントには配布されないこと", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "external" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "green" },
      nightMode: "2",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    // acc-1 (source): SCROLL_TOP_AND_RELOAD のみ。acc-2 は外部サイトのカラムしか無いため配布されない。
    expect(evalInColumnMock).toHaveBeenCalledTimes(1);
    expect(evalInColumnMock).toHaveBeenCalledWith(
      "col-1",
      WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD,
    );
  });

  it("配布元アカウントが投稿カラムしか持たない場合、再読込も実行されないこと", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "compose" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "blue" },
      nightMode: "0",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).not.toHaveBeenCalled();
  });

  it("登録に無いアカウントからの報告は、どのカラムにも配布されないこと", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({ local: { shouldAutoTagLocation: true } });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "no-such-account", snapshot },
      });
    });
    expect(evalInColumnMock).not.toHaveBeenCalled();
  });

  it("不正なJSON文字列を受信した場合、evalInColumn が一切呼ばれないこと(JSON.parse 失敗で処理中断)", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot: "invalid json {" },
      });
    });
    expect(evalInColumnMock).not.toHaveBeenCalled();
  });

  it("OFFICIAL_SETTINGS_WHITELIST_KEYS に含まれないキー(例: pushNotificationsPermission)が受信ペイロードに含まれていても、evalInColumn に渡す最終的なJSON文字列にそのキーが含まれないこと", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: {
        themeColor: "blue",
        pushNotificationsPermission: "granted",
        someOtherKey: "should_be_filtered",
      },
      nightMode: "0",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledTimes(2);
    // Check the call for acc-2 (non-source account at index 1)
    const callArg = evalInColumnMock.mock.calls[1][1];
    expect(callArg).not.toContain("pushNotificationsPermission");
    expect(callArg).not.toContain("someOtherKey");
    expect(callArg).toContain("themeColor");
  });

  it("nightMode が 0/1/2/null 以外の値(例えCookie属性を含む不正な文字列)の場合、evalInColumn に渡す最終的なJSON文字列の nightMode が undefined として扱われること(JSON.stringifyで省略されるか存在しないことを確認する)", async () => {
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          id: "acc-2",
          label: "Account 2",
          xUserId: "user2",
          dataDirectory: "/path/2",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1", pageType: "home" }),
        makeColumn({ id: "col-2", accountId: "acc-2", pageType: "home" }),
      ],
    });
    renderHook(() => useOfficialSettingsBroadcast());
    const snapshot = JSON.stringify({
      local: { themeColor: "blue" },
      nightMode: "invalid_value; path=/; domain=.x.com",
    });
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: { accountId: "acc-1", snapshot },
      });
    });
    expect(evalInColumnMock).toHaveBeenCalledTimes(2);
    // Check the call for acc-2 (non-source account at index 1)
    const callArg = evalInColumnMock.mock.calls[1][1];
    // nightMode が undefined で stringified されないことを確認
    // Extract the safeSnapshotJson from the script
    const jsonMatch = callArg.match(/var incoming=(\{.*?\});/s);
    if (jsonMatch && jsonMatch[1]) {
      const parsed = JSON.parse(jsonMatch[1]);
      expect(parsed.nightMode).toBeUndefined();
    }
  });
});

describe("useOfficialSettingsPopupReload", () => {
  beforeEach(() => {
    capturedCallbacks.clear();
    mockUnlisten.mockReset();
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "Account 1",
          xUserId: "user1",
          dataDirectory: "/path/1",
          color: "#1DA1F2",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
  });

  function emitCaptured(report = { accountId: "acc-1", snapshot: "{}" }) {
    capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
      payload: report,
    });
  }

  it.each([
    ["登録に無いアカウントの報告", { accountId: "unknown", snapshot: "{}" }],
    ["壊れたスナップショット", { accountId: "acc-1", snapshot: "{" }],
  ])("%sでは、閉じても全カラムを読み込み直さない", async (_, report) => {
    const recreateAllWebviews = vi.fn();
    renderHook(() => useOfficialSettingsPopupReload(recreateAllWebviews));
    await act(async () => {
      emitCaptured(report);
      emitClosed();
    });
    expect(recreateAllWebviews).not.toHaveBeenCalled();
  });

  function emitClosed() {
    capturedCallbacks.get(IPC_EVENTS.OFFICIAL_SETTINGS_POPUP_CLOSED)?.({
      payload: undefined,
    });
  }

  it("適用イベントなしで閉じたイベントのみ発火した場合、recreateAllWebviewsが呼ばれない", async () => {
    const recreateAllWebviews = vi.fn();
    renderHook(() => useOfficialSettingsPopupReload(recreateAllWebviews));
    await act(async () => {
      emitClosed();
    });
    expect(recreateAllWebviews).not.toHaveBeenCalled();
  });

  it("適用イベント→閉じたイベントの順で発火した場合、recreateAllWebviewsが1回呼ばれる", async () => {
    const recreateAllWebviews = vi.fn();
    renderHook(() => useOfficialSettingsPopupReload(recreateAllWebviews));
    await act(async () => {
      emitCaptured();
      emitClosed();
    });
    expect(recreateAllWebviews).toHaveBeenCalledTimes(1);
  });

  it("適用→閉じた→(再適用なしで)閉じた、の順で発火した場合、2回目は呼ばれない", async () => {
    const recreateAllWebviews = vi.fn();
    renderHook(() => useOfficialSettingsPopupReload(recreateAllWebviews));
    await act(async () => {
      emitCaptured();
      emitClosed();
      emitClosed();
    });
    expect(recreateAllWebviews).toHaveBeenCalledTimes(1);
  });

  it("適用イベント発火後にrecreateAllWebviewsの参照を差し替えてから閉じたイベントを発火すると、新しい方の関数が呼ばれる", async () => {
    const oldRecreateAllWebviews = vi.fn();
    const newRecreateAllWebviews = vi.fn();
    const { rerender } = renderHook(
      ({ fn }: { fn: () => void }) => useOfficialSettingsPopupReload(fn),
      { initialProps: { fn: oldRecreateAllWebviews } },
    );
    await act(async () => {
      emitCaptured();
    });
    rerender({ fn: newRecreateAllWebviews });
    await act(async () => {
      emitClosed();
    });
    expect(oldRecreateAllWebviews).not.toHaveBeenCalled();
    expect(newRecreateAllWebviews).toHaveBeenCalledTimes(1);
  });

  describe("useNewPostsNotification（表示言語）", () => {
    beforeEach(async () => {
      capturedCallbacks.clear();
      isPermissionGrantedMock.mockReset();
      sendNotificationMock.mockReset();
      __resetNotificationPermissionCacheForTests();
      await i18n.changeLanguage("en");
    });

    afterEach(async () => {
      await i18n.changeLanguage("ja");
    });

    it("表示言語が英語のときデスクトップ通知のタイトルと本文が英語になる", async () => {
      isPermissionGrantedMock.mockResolvedValue(true);
      const col = makeColumn({
        id: "col-1",
        pageType: "notifications",
        settings: { ...DEFAULT_COLUMN_SETTINGS, desktopNotifyEnabled: true },
      });
      useAppStore.setState({ columns: [col] });
      renderHook(() => useNewPostsNotification(vi.fn()));

      await act(async () => {
        capturedCallbacks.get(IPC_EVENTS.WEBVIEW_NEW_POSTS_COUNT)?.({
          payload: { label: "column-col-1", count: 1 },
        });
      });

      const columnName = getColumnLabel(col, i18n.t);
      expect(sendNotificationMock).toHaveBeenCalledWith({
        title: "New posts",
        body: `${columnName} has new posts`,
      });
      expect(containsJapanese(columnName)).toBe(false);
    });
  });
});

describe("休止中のカラムへの公式設定の配布と異常終了の通知", () => {
  const account = (id: string) => ({
    id,
    label: id,
    xUserId: id,
    dataDirectory: `/path/${id}`,
    color: "#1DA1F2",
    createdAt: "2026-01-01T00:00:00Z",
  });
  const suspend = (...ids: string[]) =>
    ids.forEach((id) =>
      useColumnSuspendStore.getState().setState(id, "suspended"),
    );

  beforeEach(() => {
    capturedCallbacks.clear();
    evalInColumnMock.mockReset();
    wakeAndWaitMock.mockReset();
    wakeAndWaitMock.mockResolvedValue(true);
    useColumnSuspendStore.getState().clearAll();
    useAppStore.setState({
      accounts: [account("acc-1"), account("acc-2")],
      columns: [
        makeColumn({ id: "col-1", accountId: "acc-1" }),
        makeColumn({ id: "col-2", accountId: "acc-2" }),
        makeColumn({ id: "col-3", accountId: "acc-2" }),
      ],
      isMobile: false,
    });
  });

  afterEach(() => {
    useColumnSuspendStore.getState().clearAll();
  });

  async function broadcast() {
    renderHook(() => useOfficialSettingsBroadcast());
    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED)?.({
        payload: {
          accountId: "acc-1",
          snapshot: JSON.stringify({ local: { themeColor: "blue" } }),
        },
      });
    });
  }
  const evaluatedColumns = () => evalInColumnMock.mock.calls.map(([id]) => id);

  it("休止していないカラムを配布先に優先する", async () => {
    suspend("col-2");
    await broadcast();
    expect(wakeAndWaitMock).not.toHaveBeenCalled();
    expect(evaluatedColumns()).toEqual(["col-1", "col-3"]);
  });

  it("配布先のカラムがすべて休止していても開き直して配布する", async () => {
    suspend("col-2", "col-3");
    await broadcast();
    expect(wakeAndWaitMock).toHaveBeenCalledWith("col-2");
    expect(evaluatedColumns()).toEqual(["col-1", "col-2"]);
  });

  it("開き直せなかったカラムへは送らない", async () => {
    suspend("col-2", "col-3");
    wakeAndWaitMock.mockResolvedValue(false);
    await broadcast();
    expect(evaluatedColumns()).toEqual(["col-1"]);
  });

  it("配布元のカラムが休止中なら開き直さない", async () => {
    suspend("col-1");
    await broadcast();
    expect(wakeAndWaitMock).not.toHaveBeenCalled();
    expect(evaluatedColumns()).toEqual(["col-2"]);
  });

  it.each(["suspended", "failed"] as const)(
    "描画プロセスが落ちた通知が遅れて届いても開き直さない（%s）",
    async (state) => {
      useColumnSuspendStore.getState().setState("col-1", state);
      const recreate = vi.fn();
      renderHook(() => useColumnCrashRecovery(recreate));
      await act(async () => {
        capturedCallbacks.get(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED)?.({
          payload: "col-1",
        });
      });
      expect(recreate).not.toHaveBeenCalled();
    },
  );
});
