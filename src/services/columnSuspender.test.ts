import { invoke } from "@tauri-apps/api/core";
import { IPC_COMMANDS, WEBVIEW_SCRIPTS } from "@/constants/ipc";
import {
  enqueueColumnRebuild,
  isColumnRebuildRunning,
  resetColumnRebuildQueue,
  subscribeColumnRebuildStart,
} from "@/hooks/columnRebuildQueue";
import {
  clearColumnBuild,
  isColumnBuilt,
  recordColumnBuild,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import { startAutoReloadRuntime } from "@/services/autoReloadScheduler";
import { queryColumnActivity } from "@/services/columnActivity";
import { useAppStore } from "@/store/useAppStore";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { useColumnSuspendStore } from "@/store/useColumnSuspendStore";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Column } from "@/types";
import {
  startColumnSuspension,
  wakeColumn,
  wakeColumnAndWaitForPage,
  type ColumnSuspension,
} from "./columnSuspender";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/services/columnActivity", () => ({
  queryColumnActivity: vi.fn(),
}));

const mockQuery = vi.mocked(queryColumnActivity);
const mockInvoke = vi.mocked(invoke);
const IDLE = { hasDraft: false, playingAudio: false };
const FIVE_MIN = 5 * 60_000;

const column = (id: string, order: number): Column => ({
  id,
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order,
  gridRow: 1,
  gridCol: order + 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
});

let suspension: ColumnSuspension;
let dialogOpen = false;
const recreate = vi.fn<(id: string) => Promise<void>>();

const states = () => useColumnSuspendStore.getState().states;
const setVisible = (...ids: string[]) =>
  useAutoReloadStore.getState().setVisibleColumnIds(new Set(ids));
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const removedIds = () =>
  mockInvoke.mock.calls
    .filter(([command]) => command === IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW)
    .map(([, args]) => (args as { columnId: string }).columnId);
const openedIds = () => recreate.mock.calls.map(([id]) => id);

/** 横スクロールして、止まるまで待つ */
async function scrollTo(...visible: string[]) {
  setVisible(...visible);
  suspension.notifyLayoutChanged();
  await advance(300);
}

function setEnabled(enabled: boolean) {
  useAppStore.setState({
    globalSettings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      columnSuspendEnabled: enabled,
    },
  });
}

/** 画面外の 2 つ（b, c）と画面内の a。すべて作成済み */
function setup(columns = [column("a", 0), column("b", 1), column("c", 2)]) {
  useAppStore.setState({ columns, isMobile: false, restoreInProgress: false });
  setVisible("a");
  columns.forEach((c) => recordColumnBuild(c.id, "signature"));
  suspension = startColumnSuspension({
    recreate,
    isDialogOpen: () => dialogOpen,
    isRebuilding: isColumnRebuildRunning,
    subscribeRebuildStart: subscribeColumnRebuildStart,
  });
}

async function suspendBoth() {
  await advance(FIVE_MIN + 2_000);
  expect(states()).toEqual({ b: "suspended", c: "suspended" });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  dialogOpen = false;
  resetColumnBuildRegistry();
  resetColumnRebuildQueue();
  useColumnSuspendStore.getState().clearAll();
  mockInvoke.mockResolvedValue(undefined);
  mockQuery.mockResolvedValue(IDLE);
  recreate.mockImplementation(async (id) => recordColumnBuild(id, "signature"));
  setEnabled(true);
});

afterEach(() => {
  suspension.stop();
  vi.useRealTimers();
});

describe("休止する", () => {
  it("画面外に 5 分あると休止し、画面内のカラムは休止しない", async () => {
    setup();
    await advance(FIVE_MIN);
    expect(states()).toEqual({});
    await advance(2_000);
    expect(states()).toEqual({ b: "suspended", c: "suspended" });
    expect(removedIds()).toEqual(["b", "c"]);
    expect(isColumnBuilt("b")).toBe(false);
  });

  it("設定がオフの間は休止しない", async () => {
    setEnabled(false);
    setup();
    await advance(2 * FIVE_MIN);
    expect(states()).toEqual({});
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("途中で画面に入ると時間を数え直す", async () => {
    setup([column("a", 0), column("b", 1)]);
    await advance(4 * 60_000);
    setVisible("a", "b");
    await advance(2_000);
    setVisible("a");
    await advance(2 * 60_000);
    expect(states()).toEqual({});
  });

  it("起動時に画面外にあるカラムは作り終えてから数える", async () => {
    setup([column("a", 0), column("b", 1)]);
    clearColumnBuild("b");
    await advance(FIVE_MIN);
    recordColumnBuild("b", "signature");
    await advance(FIVE_MIN - 1_000);
    expect(states()).toEqual({});
    await advance(3_000);
    expect(states()).toEqual({ b: "suspended" });
  });

  it("複数のカラムは 1 秒に 1 つずつ休止する", async () => {
    setup();
    const at: number[] = [];
    mockInvoke.mockImplementation(async () => {
      at.push(Date.now());
    });
    await advance(FIVE_MIN + 5_000);
    expect(at).toHaveLength(2);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(1_000);
  });

  it.each([
    [
      "返信を入力途中",
      () => mockQuery.mockResolvedValue({ ...IDLE, hasDraft: true }),
    ],
    [
      "画像を添付しただけ",
      () => mockQuery.mockResolvedValue({ ...IDLE, hasDraft: true }),
    ],
    [
      "状態を 3 秒以内に確かめられない",
      () => mockQuery.mockRejectedValue(new Error("timeout")),
    ],
    [
      "動画が音を出して再生されている",
      () => mockQuery.mockResolvedValue({ ...IDLE, playingAudio: true }),
    ],
    ["ダイアログを開いている", () => (dialogOpen = true)],
  ])(
    "休止できない状態の間は休止せず、終わった後に休止する: %s",
    async (_name, block) => {
      setup([column("a", 0), column("b", 1)]);
      // ダイアログは計測も止めるため、画面外の 5 分がたってから開く
      await advance(FIVE_MIN - 1_000);
      block();
      await advance(60_000);
      expect(states()).toEqual({});
      expect(removedIds()).toEqual([]);

      dialogOpen = false;
      mockQuery.mockResolvedValue(IDLE);
      await advance(60_000);
      expect(states()).toEqual({ b: "suspended" });
    },
  );

  it("見送ったカラムは 30 秒は尋ね直さない", async () => {
    mockQuery.mockResolvedValue({ ...IDLE, hasDraft: true });
    setup([column("a", 0), column("b", 1)]);
    await advance(FIVE_MIN + 2_000);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    await advance(28_000);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    await advance(3_000);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["画面に入る", () => setVisible("a", "b")],
    ["ダイアログが開く", () => (dialogOpen = true)],
    ["設定がオフになる", () => setEnabled(false)],
    [
      "全カラムの作り直しが始まる",
      () => void enqueueColumnRebuild(async () => {}),
    ],
  ])("状態を確かめている間に%sと休止を取りやめる", async (_name, change) => {
    let answer!: (v: typeof IDLE) => void;
    mockQuery.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    setup([column("a", 0), column("b", 1)]);
    await advance(FIVE_MIN + 2_000);
    expect(mockQuery).toHaveBeenCalledTimes(1);

    change();
    answer(IDLE);
    await advance(0);
    expect(states()).toEqual({});
    expect(removedIds()).toEqual([]);
  });

  it("ページを閉じられなければ休止中にしない", async () => {
    mockInvoke.mockRejectedValue(new Error("close failed"));
    setup([column("a", 0), column("b", 1)]);
    await advance(FIVE_MIN + 2_000);
    expect(removedIds()).toEqual(["b"]);
    expect(states()).toEqual({});
  });
});

describe("開き直す", () => {
  it("画面に入り、スクロールが止まると開き直す", async () => {
    setup();
    await suspendBoth();
    await scrollTo("a", "b");
    await advance(1_000);
    expect(openedIds()).toEqual(["b"]);
    expect(states()).toEqual({ c: "suspended" });
  });

  it("スクロールで通り過ぎただけのカラムは開き直さない", async () => {
    setup();
    await suspendBoth();
    setVisible("b");
    suspension.notifyLayoutChanged();
    await advance(200);
    await scrollTo("c");
    await advance(3_000);
    expect(openedIds()).toEqual(["c"]);
    expect(states()).toEqual({ b: "suspended" });
  });

  it("スクロールを続けている間は順番待ちのカラムを開き始めない", async () => {
    setup();
    await suspendBoth();
    await scrollTo("b", "c");
    for (let i = 0; i < 30; i += 1) {
      suspension.notifyLayoutChanged();
      await advance(100);
    }
    expect(openedIds()).toEqual([]);
  });

  it("順番を待っている間に画面外へ出ると取りやめる", async () => {
    setup();
    await suspendBoth();
    let finish!: () => void;
    recreate.mockImplementationOnce(
      (id) =>
        new Promise((resolve) => {
          finish = () => {
            recordColumnBuild(id, "signature");
            resolve();
          };
        }),
    );
    await scrollTo("b", "c");
    await advance(1_000);
    await scrollTo("b");
    expect(states()).toEqual({ b: "waking", c: "suspended" });
    finish();
    await advance(3_000);
    expect(openedIds()).toEqual(["b"]);
  });

  it("複数のカラムは画面に入っているものから 1 秒に 1 つずつ開き直し、残りは休止したままにする", async () => {
    setup([column("a", 0), column("b", 1), column("c", 2), column("d", 3)]);
    await advance(FIVE_MIN + 3_000);
    const at: number[] = [];
    recreate.mockImplementation(async (id) => {
      at.push(Date.now());
      recordColumnBuild(id, "signature");
    });

    await scrollTo("c", "d");
    await advance(3_000);

    expect(openedIds()).toEqual(["c", "d"]);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(1_000);
    expect(states()).toEqual({ b: "suspended" });
  });

  it("休止中のカラムのデスクトップ通知をオンにすると開き直す", async () => {
    setup();
    await suspendBoth();
    const columns = useAppStore
      .getState()
      .columns.map((c) =>
        c.id === "b"
          ? { ...c, settings: { ...c.settings, desktopNotifyEnabled: true } }
          : c,
      );
    useAppStore.setState({ columns });
    await advance(1_000);
    expect(openedIds()).toEqual(["b"]);
    expect(states()).toEqual({ c: "suspended" });
  });

  it("開き始めるまで読み込み中の状態になる", async () => {
    setup();
    await suspendBoth();
    await scrollTo("b", "c");
    expect(states()).toEqual({ b: "waking", c: "waking" });
  });

  it("設定をオフにすると休止しているカラムが 1 秒の間隔で順に開き直される", async () => {
    setup();
    await suspendBoth();
    const at: number[] = [];
    recreate.mockImplementation(async (id) => {
      at.push(Date.now());
      recordColumnBuild(id, "signature");
    });

    setEnabled(false);
    await advance(3_000);

    expect(openedIds()).toEqual(["b", "c"]);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(1_000);
    expect(states()).toEqual({});
  });

  it("開き始められないと失敗になり、自動では再試行せず、手動でもう一度開ける", async () => {
    setup();
    await suspendBoth();
    recreate.mockResolvedValueOnce(undefined);
    await scrollTo("a", "b");
    await advance(1_000);
    expect(states().b).toBe("failed");

    await scrollTo("a", "b");
    await advance(5_000);
    expect(openedIds()).toEqual(["b"]);

    await wakeColumn("b");
    expect(states()).toEqual({ c: "suspended" });
  });

  it("作り直しが例外で終わっても失敗になる", async () => {
    setup();
    await suspendBoth();
    recreate.mockRejectedValueOnce(new Error("boom"));
    await wakeColumn("b");
    expect(states().b).toBe("failed");
  });

  it("失敗したカラムは画面外に出て入り直すと再び開き直す", async () => {
    setup();
    await suspendBoth();
    recreate.mockResolvedValueOnce(undefined);
    await scrollTo("b");
    await advance(1_000);
    await scrollTo("a");
    await scrollTo("b");
    await advance(1_000);
    expect(openedIds()).toEqual(["b", "b"]);
    expect(states()).toEqual({ c: "suspended" });
  });

  it("ほかの経路で作られると休止の状態が消え、時間を数え直す", async () => {
    setup();
    await suspendBoth();
    recordColumnBuild("b", "signature");
    expect(states()).toEqual({ c: "suspended" });
    await advance(FIVE_MIN - 1_000);
    expect(states().b).toBeUndefined();
    await advance(3_000);
    expect(states().b).toBe("suspended");
  });

  it("全カラムを作り直すと休止の状態が無くなり、画面外の時間は数え直される", async () => {
    setup();
    await suspendBoth();
    let atStart: unknown;
    await enqueueColumnRebuild(async () => {
      // 作り直しの中で作られる前（作成に失敗するカラムも含む）に記録が消えている
      atStart = states();
      ["a", "b", "c"].forEach((id) => recordColumnBuild(id, "signature"));
    });
    expect(atStart).toEqual({});
    await advance(FIVE_MIN - 1_000);
    expect(states()).toEqual({});
  });

  it("作り直しの間は休止を実行しない", async () => {
    setup();
    let finish!: () => void;
    const rebuild = enqueueColumnRebuild(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await advance(2 * FIVE_MIN);
    expect(mockQuery).not.toHaveBeenCalled();
    finish();
    await rebuild;
  });

  it("休止中のカラムを削除すると記録も消える", async () => {
    setup();
    await suspendBoth();
    useAppStore.setState({ columns: [column("a", 0), column("c", 2)] });
    expect(states()).toEqual({ c: "suspended" });
  });

  it("アプリを起動し直すと休止の状態は引き継がれない", async () => {
    setup();
    await suspendBoth();
    expect(mockInvoke.mock.calls.map(([command]) => command)).toEqual([
      IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW,
      IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW,
    ]);
    vi.resetModules();
    const restarted = await import("@/store/useColumnSuspendStore");
    expect(restarted.useColumnSuspendStore.getState().states).toEqual({});
  });
});

describe("公式設定の配布などのための開き直し", () => {
  it("順番待ちで開き直し、ページが応答するまで待つ", async () => {
    setup();
    await suspendBoth();
    mockQuery.mockReset();
    mockQuery
      .mockRejectedValueOnce(new Error("loading"))
      .mockResolvedValue(IDLE);
    let result: boolean | undefined;
    void wakeColumnAndWaitForPage("b").then((v) => (result = v));

    await advance(1_000);
    expect(openedIds()).toEqual(["b"]);
    expect(result).toBeUndefined();
    await advance(1_000);
    expect(result).toBe(true);
  });

  it("ページが応答しなくても 20 秒で打ち切る", async () => {
    setup();
    await suspendBoth();
    mockQuery.mockRejectedValue(new Error("loading"));
    let result: boolean | undefined;
    void wakeColumnAndWaitForPage("b").then((v) => (result = v));

    await advance(19_000);
    expect(result).toBeUndefined();
    await advance(2_000);
    expect(result).toBe(true);
  });

  it("開き直せなければ false を返す", async () => {
    setup();
    await suspendBoth();
    recreate.mockResolvedValue(undefined);
    let result: boolean | undefined;
    void wakeColumnAndWaitForPage("b").then((v) => (result = v));
    await advance(2_000);
    expect(result).toBe(false);
  });
});

describe("休止中の自動更新", () => {
  it("休止中は自動更新されず、開き直すと間隔を数え直す", async () => {
    const auto = (c: Column): Column => ({
      ...c,
      settings: {
        ...c.settings,
        autoReloadEnabled: true,
        autoReloadInterval: 60,
      },
    });
    const reloadedAt: number[] = [];
    mockInvoke.mockImplementation(async (command, args) => {
      const a = args as { label?: string; script?: string };
      if (
        command === IPC_COMMANDS.EVAL_IN_WEBVIEW &&
        a.script === WEBVIEW_SCRIPTS.TRIGGER_RELOAD &&
        a.label?.endsWith("b")
      ) {
        reloadedAt.push(Date.now());
      }
    });
    useAppStore.setState({
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        columnSuspendEnabled: true,
        autoReloadTiming: "strict",
        autoReloadSkipHiddenColumns: false,
        autoReloadSkipWhenInactive: false,
        autoReloadSkipWhenMinimized: false,
      },
    });
    setup([column("a", 0), auto(column("b", 1))]);
    const stopAutoReload = startAutoReloadRuntime();
    try {
      await advance(FIVE_MIN + 2_000);
      expect(states()).toEqual({ b: "suspended" });
      reloadedAt.length = 0;
      await advance(3 * 60_000);
      expect(reloadedAt).toEqual([]);

      const openedAt = Date.now();
      await wakeColumn("b");
      await advance(59_000);
      expect(reloadedAt).toEqual([]);
      await advance(2_000);
      expect(reloadedAt).toHaveLength(1);
      expect(reloadedAt[0] - openedAt).toBeGreaterThanOrEqual(60_000);
    } finally {
      stopAutoReload();
    }
  });
});
