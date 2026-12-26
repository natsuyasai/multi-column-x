import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAccountRemoval } from "@/hooks/useAccountRemoval";
import { useColumnRemoval } from "@/hooks/useColumnRemoval";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";
import {
  isLeftoverDataDirectory,
  recordLeftoverDataDirectories,
} from "./leftoverDataDirectories";
import { useAppStore } from "./useAppStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const store = () => useAppStore.getState();
const dirOf = (id: string) => `/data/external_columns/column-${id}`;
const pending = () => store().globalSettings.pendingDataDirectoryDeletions;

const external = (id: string): Column => ({
  id,
  accountId: id,
  pageType: "external",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
});

/** 外部サイトのカラム x を含むプリセット with-x と、含まない without-x がある */
function setup(columns: Column[], pendingDirs: string[] = []) {
  useAppStore.setState({
    accounts: [],
    columns,
    globalSettings: {
      ...DEFAULT_GLOBAL_SETTINGS,
      presets: [
        { id: "with-x", name: "with-x", columns: [external("x")] },
        { id: "without-x", name: "without-x", columns: [external("y")] },
      ],
      pendingDataDirectoryDeletions: pendingDirs,
    },
    settingsSaveBlocked: false,
    settingsSaveFailed: false,
    restoreInProgress: false,
    isMobile: false,
  });
}

/** 削除の要求への応答を差し替える。Linux では消せてもパスを返す（作り直されうるため） */
function onDelete(respond: () => Promise<unknown>) {
  mockInvoke.mockImplementation(async (cmd, args) => {
    if (cmd === IPC_COMMANDS.GET_EXTERNAL_COLUMN_DATA_DIRECTORY) {
      return dirOf((args as { columnId: string }).columnId);
    }
    if (
      cmd === IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA ||
      cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA
    ) {
      return respond();
    }
    return undefined;
  });
}

const deleteCalls = () =>
  mockInvoke.mock.calls.filter(
    ([cmd]) => cmd === IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA,
  );

function renderColumnRemoval() {
  const { result } = renderHook(() =>
    useColumnRemoval({
      removeColumn: store().removeColumn,
      recalculateAllBounds: async () => {},
      activeColumnId: null,
      setActiveColumn: async () => {},
      setActiveColumnIdState: () => {},
      getWindowStartId: () => null,
    }),
  );
  return result.current;
}

function renderRetry() {
  const { result } = renderHook(() =>
    useAccountRemoval({
      accounts: [],
      columns: [],
      pendingRemoval: null,
      setPendingRemoval: () => {},
      setAccountNotice: () => {},
      removeAccount: store().removeAccount,
      removeColumnsByAccount: store().removeColumnsByAccount,
      addPendingDataDirectoryDeletion: store().addPendingDataDirectoryDeletion,
      setPendingDataDirectoryDeletions:
        store().setPendingDataDirectoryDeletions,
    }),
  );
  return result.current.retryPendingDataDirectoryDeletions;
}

describe("プリセットで戻した外部サイトカラムのデータフォルダ", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recordLeftoverDataDirectories([], [], []);
    onDelete(async () => null);
  });

  it("戻したカラムのフォルダは削除予定から外れ、別のプリセットへ移っても載らない", () => {
    setup([], [dirOf("x"), dirOf("z")]);
    store().loadPreset("with-x");
    expect(pending()).toEqual([dirOf("z")]);

    store().loadPreset("without-x");
    expect(pending()).toEqual([dirOf("z")]);
  });

  it("前回の起動の残りだったフォルダも、戻した後は残りとして扱わない", () => {
    recordLeftoverDataDirectories([dirOf("x")], [], []);
    setup([], [dirOf("x")]);
    store().loadPreset("with-x");
    expect(isLeftoverDataDirectory(dirOf("x"))).toBe(false);
  });

  it("削除の完了を待つ間に戻したカラムのフォルダは、完了後も削除予定に入らない", async () => {
    let finish!: (dir: string) => void;
    onDelete(() => new Promise((resolve) => (finish = resolve)));
    setup([external("x")]);
    const removed = renderColumnRemoval()("x");
    await vi.waitFor(() => expect(deleteCalls()).toHaveLength(1));

    store().loadPreset("with-x");
    finish(dirOf("x"));
    await removed;

    expect(pending()).toEqual([]);
  });

  it("WebView の破棄を待つ間に戻したカラムのフォルダは削除しない", async () => {
    let destroyed!: () => void;
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation((cmd, args) =>
      cmd === IPC_COMMANDS.REMOVE_COLUMN_WEBVIEW
        ? new Promise<void>((resolve) => (destroyed = resolve))
        : base(cmd, args),
    );
    setup([external("x")]);
    const removed = renderColumnRemoval()("x");
    await vi.waitFor(() => expect(pending()).toEqual([dirOf("x")]));

    store().loadPreset("with-x");
    destroyed();
    await removed;

    expect(deleteCalls()).toHaveLength(0);
    expect(pending()).toEqual([]);
  });

  it("再実行で消せなかったフォルダも、待つ間に戻して別のプリセットへ移ったなら予定に入れ直さない", async () => {
    let fail!: (reason: string) => void;
    onDelete(() => new Promise((_, reject) => (fail = reject)));
    setup([], [dirOf("x")]);
    const retried = renderRetry()();
    await vi.waitFor(() => expect(fail).toBeDefined());

    store().loadPreset("with-x");
    store().loadPreset("without-x");
    fail("locked");
    await retried;

    expect(pending()).toEqual([]);
  });

  it("再実行がほかの削除を待つ間に戻してまた閉じたカラムのフォルダは、削除予定に残る", async () => {
    recordLeftoverDataDirectories([dirOf("x"), dirOf("slow")], [], []);
    let finishSlow!: () => void;
    const base = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation((cmd, args) => {
      const target = args as { dataDirectory?: string } | undefined;
      if (target?.dataDirectory === dirOf("slow")) {
        return new Promise((resolve) => (finishSlow = () => resolve(false)));
      }
      // 閉じたカラムのフォルダは消せずに残る
      if (cmd === IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA) {
        return Promise.resolve(dirOf("x"));
      }
      return base(cmd, args);
    });
    setup([], [dirOf("x"), dirOf("slow")]);
    const retried = renderRetry()();
    await vi.waitFor(() => expect(finishSlow).toBeDefined());

    store().loadPreset("with-x");
    await renderColumnRemoval()("x");
    finishSlow();
    await retried;

    expect(pending()).toEqual([dirOf("x")]);
  });

  it("以前の版が残した、現存する外部カラムのフォルダは、設定の読み込み時に予定から外れる", async () => {
    mockInvoke.mockResolvedValue({
      settings: {
        accounts: [],
        columns: [external("x")],
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          pendingDataDirectoryDeletions: [dirOf("x"), dirOf("z")],
        },
      },
      loadFailed: false,
      backupPath: null,
    });
    await store().loadSettings();
    expect(pending()).toEqual([dirOf("z")]);
  });

  it("戻したカラムをもう一度閉じると、作り直されうる環境では削除予定に残る", async () => {
    recordLeftoverDataDirectories([dirOf("x")], [], []);
    onDelete(async () => dirOf("x"));
    setup([], [dirOf("x")]);
    store().loadPreset("with-x");
    await renderColumnRemoval()("x");
    expect(pending()).toEqual([dirOf("x")]);

    onDelete(async () => true);
    await renderRetry()();
    expect(pending()).toEqual([dirOf("x")]);
  });
});
