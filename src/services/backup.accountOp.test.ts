import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_COMMANDS } from "@/constants/ipc";
import type { BackupContent } from "@/lib/backupRestore";
import { performRestore } from "@/services/backup";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Account, AppSettings } from "@/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

const mockInvoke = vi.mocked(invoke);

function acc(id: string): Account {
  return {
    id,
    label: id,
    dataDirectory: `/data/${id}`,
    color: "#1d9bf0",
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const content = {
  accounts: [],
  columns: [],
  globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, presets: [] },
} as unknown as BackupContent;

let diskSettings: AppSettings;
let diskAccounts: string[];
let saveCalls: number;
let applyGate: ReturnType<typeof deferred>;
let applyRejects: boolean;
const restoredTheme = "dark" as const;

beforeEach(() => {
  mockInvoke.mockReset();
  useAppStore.setState({
    accounts: [acc("a1")],
    columns: [],
    globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
    restoreInProgress: false,
    settingsSaveBlocked: false,
  });
  diskAccounts = ["a1"];
  diskSettings = {
    accounts: [acc("a1")],
    columns: [],
    globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
  } as AppSettings;
  saveCalls = 0;
  applyGate = deferred();
  applyRejects = false;
  mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === IPC_COMMANDS.SAVE_SETTINGS) {
      const settings = (args as { settings: AppSettings }).settings;
      saveCalls += 1;
      diskSettings = settings;
      diskAccounts = settings.accounts.map((a) => a.id);
      return undefined;
    }
    if (cmd === IPC_COMMANDS.APPLY_RESTORE) {
      await applyGate.promise;
      if (applyRejects) throw { kind: "io", message: "x" };
      return {
        accounts: diskSettings.accounts,
        columns: [],
        globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, theme: restoredTheme },
      };
    }
    return undefined;
  });
});

/** 復元を開始し、apply_restore を保留した状態で返す（await しても復元の完了は待たない） */
async function startRestore() {
  const restore = performRestore(content, {}, async (apply) => apply());
  await Promise.resolve();
  expect(useAppStore.getState().restoreInProgress).toBe(true);
  return { restore };
}

describe("復元中に完了したアカウント操作の保存", () => {
  it("復元の成功中に追加されたアカウントが復元後に保存される", async () => {
    const { restore } = await startRestore();
    useAppStore.getState().addAccount(acc("a2"));
    applyGate.resolve();
    await restore;
    await useAppStore.getState().flushPendingSaves();
    expect(diskAccounts).toEqual(["a1", "a2"]);
  });

  it("復元が拒否されても復元中に追加されたアカウントが保存される", async () => {
    applyRejects = true;
    const { restore } = await startRestore();
    useAppStore.getState().addAccount(acc("a2"));
    applyGate.resolve();
    const outcome = await restore;
    await useAppStore.getState().flushPendingSaves();
    expect(outcome.status).toBe("rejected");
    expect(diskAccounts).toEqual(["a1", "a2"]);
  });

  it("復元中に完了した再認証の新しい保存先が復元後に保存される", async () => {
    const { restore } = await startRestore();
    useAppStore
      .getState()
      .updateAccount("a1", { dataDirectory: "/data/a1-new" });
    applyGate.resolve();
    await restore;
    await useAppStore.getState().flushPendingSaves();
    expect(diskSettings.accounts[0].dataDirectory).toBe("/data/a1-new");
    expect(diskSettings.globalSettings.theme).toBe(restoredTheme);
    expect(diskSettings.columns).toEqual([]);
  });

  it("復元中に保存要求が無ければ復元後に保存を追加しない", async () => {
    const { restore } = await startRestore();
    applyGate.resolve();
    await restore;
    await useAppStore.getState().flushPendingSaves();
    expect(saveCalls).toBe(0);
  });
});
