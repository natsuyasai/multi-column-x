// カラム WebView の作成が終わる前に、作り直し・削除・設定変更・ダイアログ表示が重なったときの動作
import { invoke } from "@tauri-apps/api/core";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS, OFFSCREEN } from "@/constants/ipc";
import {
  isColumnBuilt,
  resetColumnBuildRegistry,
} from "@/lib/columnBuildRegistry";
import {
  isColumnLost,
  markColumnLost,
  resetLostColumnRegistry,
} from "@/lib/lostColumnRegistry";
import { useAppStore } from "@/store/useAppStore";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";
import { resetColumnRebuildQueue } from "./columnRebuildQueue";
import { useColumns } from "./useColumns";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("@tauri-apps/plugin-os", () => ({ platform: vi.fn(() => "windows") }));

const mockInvoke = vi.mocked(invoke);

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

/** 未完了の IPC。release で完了させる */
let pending: Map<string, (() => void)[]>;
/** 完了を止める IPC の名前 */
let held: Set<string>;

function calls(command: string, columnId: string) {
  return mockInvoke.mock.calls.filter(([name, args]) => {
    if (name !== command) return false;
    const a = args as {
      columnId?: string;
      args?: { column: Column };
      bounds?: { columnId: string };
    };
    return (a.columnId ?? a.args?.column.id ?? a.bounds?.columnId) === columnId;
  });
}

function resizesOf(columnId: string) {
  return calls(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW, columnId).map(
    ([, args]) => (args as { bounds: { x: number } }).bounds.x,
  );
}

/** 実行できる処理をすべて進める（止めた IPC の手前まで） */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function release(command: string) {
  held.delete(command);
  pending.get(command)?.forEach((resolve) => resolve());
  pending.delete(command);
  await settle();
}

function setup() {
  const { result } = renderHook(() => useColumns());
  const div = document.createElement("div");
  Object.defineProperty(div, "clientHeight", { value: 900 });
  result.current.containerRef.current = div;
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetColumnBuildRegistry();
  resetLostColumnRegistry();
  resetColumnRebuildQueue();
  pending = new Map();
  held = new Set();
  mockInvoke.mockImplementation((command) => {
    const responses: Record<string, unknown> = {
      [IPC_COMMANDS.GET_EXTERNAL_COLUMN_DATA_DIRECTORY]: "/data/external",
      [IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA]: {
        directory: "/data/external",
        outcome: "deleted",
      },
    };
    const value = responses[command] ?? null;
    if (!held.has(command)) return Promise.resolve(value);
    return new Promise((resolve) => {
      const waiting = pending.get(command) ?? [];
      pending.set(command, [...waiting, () => resolve(value)]);
    });
  });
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

describe("作成中のカラムの作り直しと削除", () => {
  it("作り直しの実行中にもう一度要求しても作成は1回になる", async () => {
    held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const result = setup();

    void result.current.recreateColumnWebview("col-1");
    await settle();
    void result.current.recreateColumnWebview("col-1");
    await settle();
    await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);

    expect(calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, "col-1")).toHaveLength(1);
    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).toHaveLength(1);
  });

  it("作り直しが終わった後の要求では改めて作り直す", async () => {
    const result = setup();

    await act(() => result.current.recreateColumnWebview("col-1"));
    await act(() => result.current.recreateColumnWebview("col-1"));

    expect(calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, "col-1")).toHaveLength(2);
  });

  it("モバイルで作成の応答を待つ間に失われたカラムは続けて作り直される", async () => {
    useAppStore.setState({ isMobile: true });
    held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const result = setup();

    void result.current.recreateColumnWebview("col-1");
    await settle();
    markColumnLost("col-1");
    void result.current.recreateColumnWebview("col-1");
    await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);

    expect(calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, "col-1")).toHaveLength(2);
    expect(isColumnLost("col-1")).toBe(false);
  });

  it("作成の完了後、配置の途中に来た作り直しの要求は捨てない", async () => {
    held.add(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW);
    const result = setup();

    void result.current.recreateColumnWebview("col-1");
    await settle();
    void result.current.recreateColumnWebview("col-1");
    await settle();

    expect(calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, "col-1")).toHaveLength(2);
    await release(IPC_COMMANDS.RESIZE_COLUMN_WEBVIEW);
  });

  it("構築済みのままストアから外れたカラムの WebView は破棄される", async () => {
    const result = setup();
    await act(() => result.current.recreateColumnWebview("col-1"));
    mockInvoke.mockClear();

    act(() => useAppStore.getState().removeColumn("col-1"));
    await settle();

    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).toHaveLength(1);
  });

  it("構築済みのカラムを削除しても、破棄の要求は1回だけになる", async () => {
    const result = setup();
    await act(() => result.current.recreateColumnWebview("col-1"));
    mockInvoke.mockClear();

    await act(() => result.current.handleRemoveColumn("col-1"));
    await settle();

    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).toHaveLength(1);
  });

  it("同時に外れたカラムの破棄は、前の破棄の完了を待たずに要求する", async () => {
    const result = setup();
    await act(() => result.current.recreateColumnWebview("col-1"));
    await act(() => result.current.recreateColumnWebview("col-2"));
    mockInvoke.mockClear();
    held.add(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW);

    act(() => useAppStore.setState({ columns: [] }));
    await settle();

    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-2")).toHaveLength(1);
    await release(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW);
  });

  it("カラムの差し替えの直前に作り直されたカラムも差し替え後の定義で作られる", async () => {
    const result = setup();
    const replaced = { ...makeColumn("col-1", 1), searchQuery: "差し替え後" };
    held.add(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW);
    const replacing = result.current.replaceColumnsAndRecreateWebviews(() =>
      useAppStore.setState({ columns: [replaced] }),
    );
    await settle();
    // col-1 の破棄の後、col-2 の破棄を待つ間に作り直される
    const release1 = pending.get(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW)!;
    pending.delete(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW);
    release1.forEach((resolve) => resolve());
    await settle();
    const { createColumnWebview } = await import("@/services/columnWebview");
    await createColumnWebview(makeColumn("col-1", 1), "/data/acc-1", {
      x: 0,
      y: 0,
      width: 350,
      height: 900,
    });
    await release(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW);
    await act(() => replacing);

    const last = calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, "col-1").slice(
      -1,
    )[0];
    expect((last[1] as { args: { column: Column } }).args.column).toEqual(
      replaced,
    );
    // 作り直しの前に、間に作られた WebView も破棄している
    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).toHaveLength(2);
  });

  it("作成中に削除したカラムは一覧からすぐ消え、WebView は作成の完了後に破棄される", async () => {
    held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const result = setup();

    void result.current.recreateColumnWebview("col-1");
    await settle();
    mockInvoke.mockClear();
    void result.current.handleRemoveColumn("col-1");
    await settle();
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual(["col-2"]);
    // 作成中の WebView は Tauri に未登録で、破棄を要求しても何も閉じられない
    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).toHaveLength(0);

    await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    expect(calls(IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW, "col-1")).not.toHaveLength(
      0,
    );
    expect(isColumnBuilt("col-1")).toBe(false);
  });

  it("外部サイトのカラムはフォルダの削除が終わる前に一覧から外れる", async () => {
    useAppStore.setState({
      columns: [
        { ...makeColumn("col-1", 1), pageType: "external" },
        makeColumn("col-2", 2),
      ],
    });
    held.add(IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA);
    const result = setup();

    void result.current.handleRemoveColumn("col-1");
    await settle();

    expect(
      calls(IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA, "col-1"),
    ).toHaveLength(1);
    expect(useAppStore.getState().columns.map((c) => c.id)).toEqual(["col-2"]);
    // 途中でアプリが終了しても次回起動時に消せるよう、終わるまで削除予定に載せる
    const pendingDeletions = () =>
      useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
    expect(pendingDeletions()).toEqual(["/data/external"]);
    // 残ったカラムはフォルダの削除を待たずに詰める
    expect(resizesOf("col-2")).not.toHaveLength(0);
    await release(IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA);
    expect(pendingDeletions()).toEqual([]);
  });
});

describe("追加したカラムの配置", () => {
  it("作成の完了後に配置を送る（Linux は非表示で作成し、配置で表示する）", async () => {
    held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const result = setup();
    void result.current.handleAddColumn(makeColumn("col-3", 3));
    await settle();
    mockInvoke.mockClear();

    await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);

    expect(resizesOf("col-3")).toEqual([
      result.current.columnBounds["col-3"].x,
    ]);
  });

  it("作成中にダイアログが開いたら、作成の完了後に画面外へ退避する", async () => {
    held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
    const result = setup();
    void result.current.handleAddColumn(makeColumn("col-3", 3));
    await settle();
    result.current.setDialogOpen(true);
    mockInvoke.mockClear();

    await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);

    expect(resizesOf("col-3")).toEqual([OFFSCREEN.DESKTOP_X]);
  });

  it("モバイルでは作成の完了だけで選択中のカラムを配置し直さない", async () => {
    useAppStore.setState({ isMobile: true });
    const result = setup();
    await act(() => result.current.setActiveColumn("col-1"));
    mockInvoke.mockClear();

    await act(() => result.current.recreateColumnWebview("col-2"));

    expect(resizesOf("col-1")).toEqual([]);
  });
});

describe("作成中の設定変更", () => {
  const lastCreated = (columnId: string) =>
    (
      calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, columnId).slice(-1)[0][1] as {
        args: { column: Column };
      }
    ).args.column;

  it.each(["追加", "作り直し"])(
    "%s の作成中にカラムの設定を変えると、完了後に新しい設定で 1 回だけ作り直される",
    async (operation) => {
      held.add(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
      const result = setup();
      const id = operation === "追加" ? "col-3" : "col-1";
      void (operation === "追加"
        ? result.current.handleAddColumn(makeColumn(id, 3))
        : result.current.recreateColumnWebview(id));
      await settle();
      const settings = { ...DEFAULT_COLUMN_SETTINGS, blurImageEnabled: true };
      act(() => useAppStore.getState().updateColumn(id, { settings }));

      await release(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW);
      await settle();

      expect(calls(IPC_COMMANDS.CREATE_COLUMN_WEBVIEW, id)).toHaveLength(2);
      expect(lastCreated(id).settings).toEqual(settings);
    },
  );
});
