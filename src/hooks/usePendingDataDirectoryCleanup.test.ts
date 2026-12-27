import { invoke } from "@tauri-apps/api/core";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useAccounts } from "@/hooks/useAccounts";
import { usePendingDataDirectoryCleanup } from "@/hooks/usePendingDataDirectoryCleanup";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Column } from "@/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

const mockInvoke = vi.mocked(invoke);

const EXTERNAL_DIR = "/app/external_columns/column-col-gone";
const ACCOUNT_DIR = "/app/accounts/account-old";

function makeExternalColumn(id: string): Column {
  return {
    id,
    accountId: id,
    pageType: "external",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

function setPending(dirs: string[]) {
  useAppStore.setState({
    globalSettings: {
      ...useAppStore.getState().globalSettings,
      pendingDataDirectoryDeletions: dirs,
    },
  });
}

function deleteCalls() {
  return mockInvoke.mock.calls.filter((c) => c[0] === "delete_account_data");
}

function pending() {
  return useAppStore.getState().globalSettings.pendingDataDirectoryDeletions;
}

function renderCleanup(initialReady: boolean) {
  return renderHook(
    ({ ready }: { ready: boolean }) => {
      const { retryPendingDataDirectoryDeletions } = useAccounts();
      usePendingDataDirectoryCleanup(ready, retryPendingDataDirectoryDeletions);
    },
    { initialProps: { ready: initialReady } },
  );
}

describe("usePendingDataDirectoryCleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvoke.mockResolvedValue(undefined);
    useAppStore.setState({
      accounts: [],
      columns: [],
      isMobile: false,
      restoreInProgress: false,
    });
    setPending([]);
  });

  it("カラム復元完了後に削除予定のデータフォルダを削除して予定から外す", async () => {
    setPending([EXTERNAL_DIR]);
    renderCleanup(true);

    await act(async () => {});

    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: EXTERNAL_DIR,
    });
    expect(pending()).toEqual([]);
  });

  it("アカウント削除で残ったデータフォルダも起動時に削除して予定から外す", async () => {
    setPending([ACCOUNT_DIR]);
    renderCleanup(true);

    await act(async () => {});

    expect(mockInvoke).toHaveBeenCalledWith("delete_account_data", {
      dataDirectory: ACCOUNT_DIR,
    });
    expect(pending()).toEqual([]);
  });

  it("起動時に削除できなかったデータフォルダは削除予定に残る", async () => {
    setPending([EXTERNAL_DIR, ACCOUNT_DIR]);
    mockInvoke.mockImplementation(async (_cmd, args) => {
      if ((args as { dataDirectory: string }).dataDirectory === EXTERNAL_DIR) {
        throw new Error("locked");
      }
      return undefined;
    });
    renderCleanup(true);

    await act(async () => {});

    expect(pending()).toEqual([EXTERNAL_DIR]);
  });

  it("現在使われている外部サイトカラムのフォルダは削除せず予定から外す", async () => {
    const activeDir = "/app/external_columns/column-col-live";
    useAppStore.setState({ columns: [makeExternalColumn("col-live")] });
    setPending([activeDir]);
    renderCleanup(true);

    await act(async () => {});

    expect(mockInvoke).not.toHaveBeenCalledWith(
      "delete_account_data",
      expect.anything(),
    );
    expect(pending()).toEqual([]);
  });

  it("復元完了前は実行しない", async () => {
    setPending([EXTERNAL_DIR]);
    const { rerender } = renderCleanup(false);

    await act(async () => {});
    expect(deleteCalls()).toHaveLength(0);
    expect(pending()).toEqual([EXTERNAL_DIR]);

    rerender({ ready: true });
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(1);
    expect(pending()).toEqual([]);
  });

  it("起動中に1回だけ実行する", async () => {
    setPending([EXTERNAL_DIR]);
    const { rerender } = renderCleanup(true);
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(1);

    setPending([ACCOUNT_DIR]);
    rerender({ ready: true });
    rerender({ ready: false });
    rerender({ ready: true });
    await act(async () => {});

    expect(deleteCalls()).toHaveLength(1);
  });

  it("バックアップ復元中は実行しない", async () => {
    setPending([EXTERNAL_DIR]);
    useAppStore.setState({ restoreInProgress: true });
    renderCleanup(true);

    await act(async () => {});

    expect(deleteCalls()).toHaveLength(0);
    expect(pending()).toEqual([EXTERNAL_DIR]);
  });

  it("カラム復元の完了時点でバックアップ復元中なら、復元の終了後に1回だけ再実行する", async () => {
    setPending([EXTERNAL_DIR]);
    act(() => {
      useAppStore.setState({ restoreInProgress: true });
    });
    const { rerender } = renderCleanup(false);
    rerender({ ready: true });
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(0);

    act(() => {
      useAppStore.setState({ restoreInProgress: false });
    });
    await act(async () => {});

    expect(deleteCalls()).toHaveLength(1);
    expect(pending()).toEqual([]);
  });

  it("起動時の再実行が済んだ後にバックアップ復元を行っても再実行は繰り返さない", async () => {
    setPending([EXTERNAL_DIR]);
    renderCleanup(true);
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(1);

    setPending([ACCOUNT_DIR]);
    act(() => {
      useAppStore.setState({ restoreInProgress: true });
    });
    act(() => {
      useAppStore.setState({ restoreInProgress: false });
    });
    await act(async () => {});

    expect(deleteCalls()).toHaveLength(1);
  });

  it("復元中に起動準備が整い、復元終了後にもう一度復元しても再実行は1回だけ", async () => {
    setPending([EXTERNAL_DIR]);
    act(() => {
      useAppStore.setState({ restoreInProgress: true });
    });
    const { rerender } = renderCleanup(false);
    rerender({ ready: true });
    await act(async () => {});

    act(() => {
      useAppStore.setState({ restoreInProgress: false });
    });
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(1);

    setPending([ACCOUNT_DIR]);
    act(() => {
      useAppStore.setState({ restoreInProgress: true });
    });
    act(() => {
      useAppStore.setState({ restoreInProgress: false });
    });
    await act(async () => {});

    expect(deleteCalls()).toHaveLength(1);
  });

  it("カラム復元の完了前にバックアップ復元が終わった場合は、カラム復元の完了時に再実行する", async () => {
    setPending([EXTERNAL_DIR]);
    act(() => {
      useAppStore.setState({ restoreInProgress: true });
    });
    const { rerender } = renderCleanup(false);
    act(() => {
      useAppStore.setState({ restoreInProgress: false });
    });
    await act(async () => {});
    expect(deleteCalls()).toHaveLength(0);

    rerender({ ready: true });
    await act(async () => {});

    expect(deleteCalls()).toHaveLength(1);
    expect(pending()).toEqual([]);
  });
});

describe("起動時に見つけた、参照されていない外部カラムのデータフォルダ", () => {
  const dirOf = (id: string) => `/app/external_columns/column-${id}`;
  /** 削除は消せても作り直されうる（Linux と同じ） */
  let mayReappear: boolean;
  let found: string[];

  beforeEach(() => {
    vi.clearAllMocks();
    mayReappear = false;
    found = [dirOf("old")];
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "take_unreferenced_external_directories") return found;
      if (cmd === "delete_account_data") return mayReappear;
      return undefined;
    });
    useAppStore.setState({
      accounts: [],
      columns: [],
      restoreInProgress: false,
      settingsSaveBlocked: false,
    });
    setPending([]);
  });

  const deletedDirs = () =>
    deleteCalls().map(
      ([, args]) => (args as { dataDirectory: string }).dataDirectory,
    );
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 10)));

  it("カラムの復元が終わってから削除し、削除予定に残さない", async () => {
    const { rerender } = renderCleanup(false);
    await settle();
    expect(mockInvoke).not.toHaveBeenCalled();

    rerender({ ready: true });
    await settle();
    expect(deletedDirs()).toEqual([dirOf("old")]);
    expect(pending()).toEqual([]);
  });

  it("前回の起動の残りなので、作り直されうる環境でも削除予定に残さない", async () => {
    mayReappear = true;
    renderCleanup(true);
    await settle();
    expect(deletedDirs()).toEqual([dirOf("old")]);
    expect(pending()).toEqual([]);
  });

  it("消せなければ削除予定に残す", async () => {
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "take_unreferenced_external_directories") return found;
      if (cmd === "delete_account_data") throw new Error("locked");
      return undefined;
    });
    renderCleanup(true);
    await settle();
    expect(pending()).toEqual([dirOf("old")]);
  });

  it("カラムかプリセットが参照しているものは消さない", async () => {
    found = [dirOf("shown"), dirOf("preset"), dirOf("old")];
    useAppStore.setState((state) => ({
      columns: [makeExternalColumn("shown")],
      globalSettings: {
        ...state.globalSettings,
        presets: [
          { id: "p", name: "p", columns: [makeExternalColumn("preset")] },
        ],
      },
    }));
    renderCleanup(true);
    await settle();
    expect(deletedDirs()).toEqual([dirOf("old")]);
    useAppStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, presets: [] },
    }));
  });

  it("設定を読めなかった起動では探さない", async () => {
    useAppStore.setState({ settingsSaveBlocked: true });
    renderCleanup(true);
    await settle();
    expect(mockInvoke).not.toHaveBeenCalled();
    useAppStore.setState({ settingsSaveBlocked: false });
  });

  it("探している間に復元が始まったら、次の起動に回す", async () => {
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "take_unreferenced_external_directories") {
        useAppStore.setState({ restoreInProgress: true });
        return found;
      }
      return undefined;
    });
    renderCleanup(true);
    await settle();
    expect(deletedDirs()).toEqual([]);
    expect(pending()).toEqual([]);
    useAppStore.setState({ restoreInProgress: false });
  });
});
