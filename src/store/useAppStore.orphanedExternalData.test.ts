import { invoke } from "@tauri-apps/api/core";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Account,
  type Column,
  type ColumnPreset,
} from "@/types";
import { useAppStore } from "./useAppStore";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const store = () => useAppStore.getState();

const account: Account = {
  id: "acc-1",
  label: "A",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const column = (id: string, pageType: Column["pageType"]): Column => ({
  id,
  accountId: pageType === "external" ? id : "acc-1",
  pageType,
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
});
const external = (id: string) => column(id, "external");
const preset = (id: string, columns: Column[]): ColumnPreset => ({
  id,
  name: id,
  columns,
});

const setup = (columns: Column[], presets: ColumnPreset[]) =>
  useAppStore.setState({
    accounts: [account],
    columns,
    globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, presets },
    settingsSaveBlocked: false,
    restoreInProgress: false,
  });

const deletedIds = () =>
  mockInvoke.mock.calls
    .filter(([cmd]) => cmd === IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA)
    .map(([, args]) => (args as { columnId: string }).columnId);

describe("どこからも参照されなくなった外部サイトカラムのデータフォルダ", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue(undefined);
  });

  it("プリセットの読み込みで配置から外れると削除される", async () => {
    setup(
      [external("gone"), external("stay"), column("home", "home")],
      [preset("p1", [external("stay")])],
    );
    store().loadPreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual(["gone"]);
  });

  it("ほかのプリセットが参照していれば、読み込みで外れても削除されない", async () => {
    setup(
      [external("ext")],
      [preset("p1", [column("home", "home")]), preset("p2", [external("ext")])],
    );
    store().loadPreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual([]);
  });

  it("プリセットの削除で参照が無くなると削除される", async () => {
    setup(
      [external("shown")],
      [
        preset("p1", [external("gone"), external("shown"), external("other")]),
        preset("p2", [external("other")]),
      ],
    );
    store().deletePreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual(["gone"]);
  });

  it("消せなかったフォルダは削除予定に登録される", async () => {
    mockInvoke.mockImplementation(async (cmd) =>
      cmd === IPC_COMMANDS.DELETE_EXTERNAL_COLUMN_DATA
        ? {
            directory: "/data/external_columns/column-gone",
            outcome: "failed",
          }
        : undefined,
    );
    setup([], [preset("p1", [external("gone")])]);
    store().deletePreset("p1");
    await waitFor(() =>
      expect(store().globalSettings.pendingDataDirectoryDeletions).toEqual([
        "/data/external_columns/column-gone",
      ]),
    );
  });

  it("読み込めないプリセットを指定したときは何も削除されない", async () => {
    setup(
      [external("shown")],
      [preset("p1", [{ ...column("c", "home"), accountId: "removed" }])],
    );
    store().loadPreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual([]);
  });

  it("設定を保存できない状態では削除されない", async () => {
    setup([], [preset("p1", [external("gone")])]);
    useAppStore.setState({ settingsSaveBlocked: true });
    store().deletePreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual([]);
  });

  it("設定の保存に失敗したときは削除されない", async () => {
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === IPC_COMMANDS.SAVE_SETTINGS) throw "disk full";
    });
    setup([], [preset("p1", [external("gone")])]);
    store().deletePreset("p1");
    await store().flushPendingSaves();
    expect(deletedIds()).toEqual([]);
  });
});
