import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import {
  DEFAULT_GLOBAL_SETTINGS,
  type Account,
  type AppSettings,
} from "@/types";
import {
  beginAddingDataDirectory,
  deleteUnusedDataDirectory,
} from "./accountWindowFlows";
import { useAccountRemoval } from "./useAccountRemoval";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);
const store = () => useAppStore.getState();
const DIR = "/data/accounts/account-a";
const NEW_DIR = "/data/accounts/account-a-reauth";
const pending = () => store().globalSettings.pendingDataDirectoryDeletions;

const account = (id: string, dataDirectory: string): Account => ({
  id,
  label: id,
  dataDirectory,
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
});

/** 保存済みの設定 */
let disk: AppSettings;
/** 消したフォルダと、その時点で保存済みの設定がそのフォルダをどう扱っていたか */
let deletions: { dir: string; registered: boolean; scheduled: boolean }[];
let save: () => Promise<void>;
let mayReappear: boolean;

const failSave = async () => {
  throw new Error("disk full");
};

function setup() {
  deletions = [];
  save = async () => {};
  mayReappear = false;
  useAppStore.setState({
    accounts: [account("a", DIR), account("b", "/data/accounts/account-b")],
    columns: [],
    globalSettings: DEFAULT_GLOBAL_SETTINGS,
    settingsSaveBlocked: false,
    settingsSaveFailed: false,
    restoreInProgress: false,
    isMobile: false,
  });
  disk = {
    accounts: store().accounts,
    columns: [],
    globalSettings: DEFAULT_GLOBAL_SETTINGS,
  };
  mockInvoke.mockReset();
  mockInvoke.mockImplementation(async (cmd, args) => {
    if (cmd === IPC_COMMANDS.SAVE_SETTINGS) {
      await save();
      disk = (args as { settings: AppSettings }).settings;
    }
    if (cmd === IPC_COMMANDS.DELETE_ACCOUNT_DATA) {
      const dir = (args as { dataDirectory: string }).dataDirectory;
      deletions.push({
        dir,
        registered: disk.accounts.some((a) => a.id === "a"),
        scheduled:
          disk.globalSettings.pendingDataDirectoryDeletions.includes(dir),
      });
      return mayReappear;
    }
    return undefined;
  });
}

function renderRemoval() {
  const setAccountNotice = vi.fn();
  const { result } = renderHook(() =>
    useAccountRemoval({
      accounts: store().accounts,
      columns: [],
      pendingRemoval: { id: "a", label: "a", dataDirectory: DIR },
      setPendingRemoval: () => {},
      setAccountNotice,
      removeAccount: store().removeAccount,
      removeColumnsByAccount: store().removeColumnsByAccount,
      addPendingDataDirectoryDeletion: store().addPendingDataDirectoryDeletion,
      setPendingDataDirectoryDeletions:
        store().setPendingDataDirectoryDeletions,
    }),
  );
  return { ...result.current, setAccountNotice };
}

const unregistered = (dir: string) => ({
  dir,
  registered: false,
  scheduled: true,
});

describe("アカウントの削除での、設定の保存とデータの削除の順番", () => {
  beforeEach(setup);

  it("登録を外した設定と削除予定の保存が終わってから、データを消す", async () => {
    save = () => new Promise((resolve) => setTimeout(resolve, 20));
    await renderRemoval().confirmRemoval();
    expect(deletions).toEqual([unregistered(DIR)]);
    expect(store().accounts.map((a) => a.id)).toEqual(["b"]);
    expect(pending()).toEqual([]);
  });

  it("保存できなければデータを消さず削除予定に残し、保存できるようになれば再実行で消す", async () => {
    save = failSave;
    const removal = renderRemoval();
    await removal.confirmRemoval();
    expect(deletions).toEqual([]);
    expect(store().accounts.map((a) => a.id)).toEqual(["b"]);
    expect(pending()).toEqual([DIR]);
    // 保存の失敗は、保存側の通知が知らせる
    expect(removal.setAccountNotice).not.toHaveBeenCalled();

    save = async () => {};
    expect(await removal.retryPendingDataDirectoryDeletions()).toEqual({
      remaining: 0,
    });
    expect(deletions).toEqual([unregistered(DIR)]);
    expect(pending()).toEqual([]);
  });

  it("失敗していた保存がやり直しで成功すれば、データを消す", async () => {
    // 登録を外したときに積まれた保存は、すべて失敗する
    save = failSave;
    const removal = renderRemoval();
    const queued = store().ensureSettingsSaved;
    useAppStore.setState({
      ensureSettingsSaved: async () => {
        await store().flushPendingSaves();
        expect(store().settingsSaveFailed).toBe(true);
        save = async () => {};
        return queued();
      },
    });
    await removal.confirmRemoval();
    useAppStore.setState({ ensureSettingsSaved: queued });
    expect(deletions).toEqual([unregistered(DIR)]);
    expect(pending()).toEqual([]);
  });

  it("確認中に再認証で保存先が替わっていれば、新しい保存先も保存の後に消す", async () => {
    const removal = renderRemoval();
    store().updateAccount("a", { dataDirectory: NEW_DIR });
    await removal.confirmRemoval();
    expect(deletions).toEqual([unregistered(DIR), unregistered(NEW_DIR)]);
    expect(pending()).toEqual([]);
  });

  it("再認証後のカラムの作り直しが使っている保存先は消さず、再認証の側に任せる", async () => {
    const removal = renderRemoval();
    store().updateAccount("a", { dataDirectory: NEW_DIR });
    beginAddingDataDirectory(DIR);
    await removal.confirmRemoval();
    expect(deletions).toEqual([unregistered(NEW_DIR)]);
    expect(pending()).toEqual([DIR]);
    await deleteUnusedDataDirectory(DIR, "test");
    expect(pending()).toEqual([]);
  });

  it("作り直されうる環境では、消せても削除予定に残す", async () => {
    mayReappear = true;
    await renderRemoval().confirmRemoval();
    expect(deletions).toEqual([unregistered(DIR)]);
    expect(pending()).toEqual([DIR]);
  });
});
