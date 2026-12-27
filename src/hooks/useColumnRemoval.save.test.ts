import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";
import { useAccountRemoval } from "./useAccountRemoval";
import { useColumnRemoval } from "./useColumnRemoval";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const store = () => useAppStore.getState();
const DIR = "/data/external_columns/column-x";
const pending = () => store().globalSettings.pendingDataDirectoryDeletions;

const column: Column = {
  id: "x",
  accountId: "x",
  pageType: "external",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
};

/** 削除を呼んだ時点で、保存済みの設定にカラムが残っていたか */
let columnOnDiskAtDeletion: boolean[];
let save: () => Promise<void>;

function setup(state: Partial<ReturnType<typeof store>> = {}) {
  columnOnDiskAtDeletion = [];
  save = async () => {};
  let onDisk = [column.id];
  mockInvoke.mockReset();
  mockInvoke.mockImplementation(async (cmd, args) => {
    switch (cmd) {
      case IPC_COMMANDS.GET_EXTERNAL_COLUMN_DATA_DIRECTORY:
        return DIR;
      case IPC_COMMANDS.SAVE_SETTINGS: {
        await save();
        const { settings } = args as { settings: { columns: Column[] } };
        onDisk = settings.columns.map((c) => c.id);
        return undefined;
      }
      case IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA:
        columnOnDiskAtDeletion.push(onDisk.includes(column.id));
        return { directory: DIR, outcome: "deleted" };
      case IPC_COMMANDS.DELETE_ACCOUNT_DATA:
        columnOnDiskAtDeletion.push(onDisk.includes(column.id));
        return false;
      default:
        return undefined;
    }
  });
  useAppStore.setState({
    accounts: [],
    columns: [column],
    globalSettings: DEFAULT_GLOBAL_SETTINGS,
    settingsSaveBlocked: false,
    settingsSaveFailed: false,
    restoreInProgress: false,
    isMobile: false,
    ...state,
  });
}

function removeColumnX(): Promise<void> {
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
  return result.current("x");
}

function retry(): Promise<{ remaining: number }> {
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
  return result.current.retryPendingDataDirectoryDeletions();
}

const failSave = async () => {
  throw new Error("disk full");
};

describe("外部サイトカラムを閉じたときの、設定の保存とデータの削除の順番", () => {
  beforeEach(() => setup());

  it("カラムを外した設定の保存が終わってから、データを消す", async () => {
    save = () => new Promise((resolve) => setTimeout(resolve, 20));
    await removeColumnX();
    expect(columnOnDiskAtDeletion).toEqual([false]);
    expect(pending()).toEqual([]);
  });

  it("保存を待つ間に戻ったカラムのデータは消さない", async () => {
    let saved!: () => void;
    save = () => new Promise((resolve) => (saved = resolve));
    const removed = removeColumnX();
    await vi.waitFor(() => expect(pending()).toEqual([DIR]));

    store().replaceColumns([column]);
    save = async () => {};
    saved();
    await removed;

    expect(columnOnDiskAtDeletion).toEqual([]);
  });

  it("保存できなければデータを消さず、削除予定に残す", async () => {
    save = failSave;
    await removeColumnX();
    expect(columnOnDiskAtDeletion).toEqual([]);
    expect(pending()).toEqual([DIR]);
  });

  it.each([{ settingsSaveBlocked: true }, { restoreInProgress: true }])(
    "保存が止まっている間（%o）はデータを消さず、削除予定に残す",
    async (state) => {
      setup(state);
      await removeColumnX();
      expect(columnOnDiskAtDeletion).toEqual([]);
      expect(pending()).toEqual([DIR]);
    },
  );

  it("一度失敗した保存がやり直しで成功すれば、データを消す", async () => {
    let failures = 2;
    save = async () => {
      if (failures-- > 0) await failSave();
    };
    await removeColumnX();
    expect(columnOnDiskAtDeletion).toEqual([false]);
    expect(pending()).toEqual([]);
  });

  it("保存できない間の再実行は何も消さず、残り件数を返す。保存できるようになれば消す", async () => {
    save = failSave;
    await removeColumnX();
    expect(await retry()).toEqual({ remaining: 1 });
    expect(columnOnDiskAtDeletion).toEqual([]);
    expect(pending()).toEqual([DIR]);

    save = async () => {};
    expect(await retry()).toEqual({ remaining: 0 });
    expect(columnOnDiskAtDeletion).toEqual([false]);
    expect(pending()).toEqual([]);
  });
});
