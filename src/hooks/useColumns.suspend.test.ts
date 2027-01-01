// 休止の制御を useColumns の公開の入口から確かめる（Linux のデスクトップ）
import { invoke } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";
import { act, renderHook } from "@testing-library/react";
import { IPC_COMMANDS, WEBVIEW_SCRIPTS } from "@/constants/ipc";
import {
  isColumnBuilt,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import { queryColumnActivity } from "@/services/columnActivity";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Column } from "@/types";
import { resetColumnRebuildQueue } from "./columnRebuildQueue";
import { useColumnNavigation } from "./useColumnNavigation";
import { useColumns } from "./useColumns";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onMoved: vi.fn().mockResolvedValue(() => {}),
  }),
}));
vi.mock("@tauri-apps/plugin-os", () => ({ platform: vi.fn(() => "linux") }));
vi.mock("@/services/columnActivity", () => ({
  queryColumnActivity: vi.fn(),
}));

const mockInvoke = vi.mocked(invoke);
const FIVE_MIN = 5 * 60_000;
const WIDTH = 400;

const column = (id: string, order: number): Column => ({
  id,
  accountId: "acc-1",
  pageType: "home",
  width: WIDTH,
  order,
  gridRow: 1,
  gridCol: order + 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
});

const states = () => useColumnSuspendStore.getState().states;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const callsOf = (command: string) =>
  mockInvoke.mock.calls.filter(([c]) => c === command);
const createdIds = () =>
  callsOf(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW).map(
    ([, a]) => (a as { args: { column: Column } }).args.column.id,
  );
const resizedIds = () =>
  callsOf(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW).map(
    ([, a]) => (a as { bounds: { columnId: string } }).bounds.columnId,
  );

interface Api {
  columns: ReturnType<typeof useColumns>;
  navigation: ReturnType<typeof useColumnNavigation>;
}

let unmount: () => void = () => {};

/** 画面内の a と、画面外の b, c を作り終えた状態にする */
async function setup() {
  const container = {
    clientHeight: 800,
    clientWidth: WIDTH,
  } as HTMLDivElement;
  const scrollbar = { scrollLeft: 0 } as HTMLDivElement;
  const hook = renderHook(() => {
    const columns = useColumns();
    const navigation = useColumnNavigation({
      columns: columns.columns,
      columnBounds: columns.columnBounds,
      scrollbarRef: columns.scrollbarRef,
      dialogOpen: false,
      recreateColumnWebview: columns.recreateColumnWebview,
    });
    return { columns, navigation };
  });
  unmount = hook.unmount;
  const api = () => hook.result.current;
  api().columns.containerRef.current = container;
  api().columns.scrollbarRef.current = scrollbar;
  await act(async () => {
    const restored = api().columns.restoreColumns(40);
    await vi.advanceTimersByTimeAsync(3_000);
    await restored;
  });
  const scrollTo = async (left: number) => {
    scrollbar.scrollLeft = left;
    await act(() => api().columns.recalculateAllBounds());
    await advance(1_500);
  };
  return { api, scrollbar, scrollTo };
}

async function suspendOffscreen() {
  await advance(FIVE_MIN + 3_000);
  expect(states()).toEqual({ b: "suspended", c: "suspended" });
  mockInvoke.mockClear();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(platform).mockReturnValue("linux");
  mockInvoke.mockResolvedValue(undefined);
  vi.mocked(queryColumnActivity).mockResolvedValue({
    hasDraft: false,
    playingAudio: false,
  });
  resetColumnBuildRegistry();
  resetColumnRebuildQueue();
  useColumnSuspendStore.getState().clearAll();
  useAutoReloadStore.getState().setVisibleColumnIds(new Set(["a"]));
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
    columns: [column("a", 0), column("b", 1), column("c", 2)],
    isMobile: false,
    restoreInProgress: false,
    flushPendingSaves: async () => {},
    globalSettings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      columnSuspendEnabled: true,
    },
  });
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe("Linux で画面外のカラムを休止する", () => {
  it("横スクロールで画面に入ったカラムを開き直し、画面外は休止したままにする", async () => {
    const { scrollTo } = await setup();
    await suspendOffscreen();

    await scrollTo(WIDTH);

    expect(createdIds()).toEqual(["b"]);
    expect(states()).toEqual({ c: "suspended" });
    expect(resizedIds()).toContain("b");
    expect(resizedIds()).not.toContain("c");
  });

  it("Linux 以外では休止しない", async () => {
    vi.mocked(platform).mockReturnValue("windows");
    await setup();
    await advance(2 * FIVE_MIN);
    expect(states()).toEqual({});
  });

  it("ダイアログを開いている間は休止しない", async () => {
    const { api } = await setup();
    act(() => api().columns.setDialogOpen(true));
    await advance(2 * FIVE_MIN);
    expect(states()).toEqual({});
    act(() => api().columns.setDialogOpen(false));
    await advance(FIVE_MIN + 3_000);
    expect(states()).toEqual({ b: "suspended", c: "suspended" });
  });

  it.each([
    ["更新ボタンを押す", (api: Api) => api.navigation.handleReload("b")],
    [
      "ページの再読み込みボタンを押す",
      (api: Api) => api.columns.recreateColumnWebview("b"),
    ],
    [
      "更新のキー操作をする",
      (api: Api) => {
        act(() => api.navigation.handleJumpToColumn("a"));
        return api.navigation.handleReload("b");
      },
    ],
    [
      "カラムの設定を変えて適用する",
      (api: Api) => {
        api.columns.handleUpdateColumn("b", { width: 300 });
        return api.columns.recreateColumnWebview("b");
      },
    ],
    ["もう一度開くボタンを押す", (api: Api) => api.columns.wakeColumn("b")],
  ])("操作すると画面外でも開き直す: %s", async (_name, operate) => {
    const { api } = await setup();
    await suspendOffscreen();

    await act(async () => {
      await operate(api());
    });

    expect(createdIds()).toEqual(["b"]);
    expect(isColumnBuilt("b")).toBe(true);
    expect(states()).toEqual({ c: "suspended" });
  });

  it("キー操作でそのカラムへ移動すると開き直す", async () => {
    const { api, scrollbar, scrollTo } = await setup();
    await suspendOffscreen();

    act(() => api().navigation.handleJumpToColumnByIndex(2));
    await scrollTo(scrollbar.scrollLeft);

    expect(createdIds()).toEqual(["c"]);
  });

  it.each(["strict", "jitter"] as const)(
    "全カラムの更新では休止しているカラムを開き直さない（%s）",
    async (timing) => {
      useAppStore.setState({
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          columnSuspendEnabled: true,
          autoReloadTiming: timing,
        },
      });
      const { api } = await setup();
      await suspendOffscreen();

      await act(async () => {
        const done = api().navigation.handleReloadAll();
        await vi.advanceTimersByTimeAsync(10_000);
        await done;
      });

      expect(createdIds()).toEqual([]);
      expect(states()).toEqual({ b: "suspended", c: "suspended" });
      const evaluated = callsOf(IPC_COMMANDS.EVAL_IN_WEBVIEW).map(
        ([, a]) => a as { label: string; script: string },
      );
      expect(evaluated).toEqual([
        { label: "column-a", script: WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD },
      ]);
    },
  );

  it("全カラムを作り直すとすべてのカラムが開かれる", async () => {
    const { api } = await setup();
    await suspendOffscreen();

    await act(async () => {
      const done = api().columns.recreateAllWebviews();
      await vi.advanceTimersByTimeAsync(5_000);
      await done;
    });

    expect(createdIds()).toEqual(["a", "b", "c"]);
    expect(states()).toEqual({});
  });

  it("休止していても削除できる", async () => {
    const { api } = await setup();
    await suspendOffscreen();

    await act(() => api().columns.handleRemoveColumn("b"));

    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual(["a", "c"]);
    expect(states()).toEqual({ c: "suspended" });
  });

  it("休止していても並び替えができ、開き直さない", async () => {
    const { api } = await setup();
    await suspendOffscreen();

    await act(() => api().columns.handleMoveColumnGroup(2, 1));
    await advance(3_000);

    expect(api().columns.columnBounds.c.x).toBe(WIDTH);
    expect(api().columns.columnBounds.b.x).toBe(2 * WIDTH);
    // 並び替え先も画面外なので開き直さない
    expect(createdIds()).toEqual([]);
    expect(states()).toEqual({ b: "suspended", c: "suspended" });
  });

  it("休止していても幅を変えられる", async () => {
    const { api } = await setup();
    await suspendOffscreen();

    act(() => api().columns.handleUpdateColumn("b", { width: 500 }));
    await act(() => api().columns.recalculateAllBounds());

    expect(api().columns.columnBounds.b.width).toBe(500);
    expect(createdIds()).toEqual([]);
  });
});
