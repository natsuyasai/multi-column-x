import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const makeAccount = (id: string): Account => ({
  id,
  label: id,
  dataDirectory: `/data/${id}`,
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
});

const makeColumn = (id: string, patch: Partial<Column>): Column => ({
  id,
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
  ...patch,
});

const kept = makeColumn("kept", { accountId: "acc-1" });
const orphan = makeColumn("orphan", { accountId: "removed" });
const external = makeColumn("ext", { accountId: "ext", pageType: "external" });
const current = makeColumn("current", { accountId: "acc-1" });

const setPresets = (presets: ColumnPreset[]) =>
  useAppStore.setState({
    globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, presets },
  });

describe("削除済みアカウントへの参照", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue(undefined);
    useAppStore.setState({
      accounts: [makeAccount("acc-1"), makeAccount("acc-2")],
      columns: [current],
      globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, defaultAccountId: "acc-1" },
      settingsSaveBlocked: false,
    });
  });

  it("既定のアカウントを削除すると既定の指定が外れる", () => {
    store().removeAccount("acc-1");
    expect(store().globalSettings.defaultAccountId).toBeUndefined();
  });

  it("既定でないアカウントを削除しても既定の指定は残る", () => {
    store().removeAccount("acc-2");
    expect(store().globalSettings.defaultAccountId).toBe("acc-1");
  });

  it.each([
    ["removed", undefined],
    ["acc-1", "acc-1"],
  ])(
    "保存済みの既定アカウントが %s のとき、読み込むと %s になる",
    async (defaultAccountId, expected) => {
      mockInvoke.mockResolvedValueOnce({
        settings: {
          accounts: [makeAccount("acc-1")],
          columns: [],
          globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, defaultAccountId },
        },
        loadFailed: false,
        backupPath: null,
      });
      await store().loadSettings();
      expect(store().globalSettings.defaultAccountId).toBe(expected);
    },
  );

  it("プリセットを読み込むと削除済みアカウントのカラムだけが除かれ、外部サイトのカラムは残る", () => {
    setPresets([{ id: "p1", name: "P", columns: [kept, orphan, external] }]);
    store().loadPreset("p1");
    expect(store().columns).toEqual([kept, external]);
    // 同じ ID のアカウントは戻らないが、利用者が作ったプリセットは勝手に書き換えない
    expect(store().globalSettings.presets[0].columns).toHaveLength(3);
  });

  it("読み込めるカラムが無いプリセットを読み込んでも現在の配置は変わらない", () => {
    setPresets([{ id: "p1", name: "P", columns: [orphan] }]);
    store().loadPreset("p1");
    expect(store().columns).toEqual([current]);
  });

  it("空のプリセットは従来どおり空の配置として読み込める", () => {
    setPresets([{ id: "p1", name: "P", columns: [] }]);
    store().loadPreset("p1");
    expect(store().columns).toEqual([]);
  });
});
