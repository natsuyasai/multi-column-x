import { invoke } from "@tauri-apps/api/core";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { removeColumnWebview } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS, type Column } from "@/types";
import { useAccountRemoval } from "./useAccountRemoval";
import { useColumnRemoval } from "./useColumnRemoval";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/services/columnWebview", () => ({
  removeColumnWebview: vi.fn(),
}));

const mockRemoveWebview = vi.mocked(removeColumnWebview);

function makeColumn(id: string, accountId: string, order: number): Column {
  return {
    id,
    accountId,
    pageType: "home",
    width: 350,
    order,
    gridRow: 1,
    gridCol: order + 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

function setup(
  columns: Column[],
  activeColumnId: string,
  isMobile = true,
  removeColumnsByAccount: (accountId: string) => void = () => {},
) {
  useAppStore.setState({ columns, accounts: [], isMobile });
  const setActiveColumnIdState = vi.fn();
  const setActiveColumn = vi.fn(async () => {});
  renderHook(() =>
    useColumnRemoval({
      removeColumn: () => {},
      recalculateAllBounds: async () => {},
      activeColumnId,
      setActiveColumn,
      setActiveColumnIdState,
      getWindowStartId: () => null,
    }),
  );
  const { result } = renderHook(() =>
    useAccountRemoval({
      accounts: [],
      columns,
      pendingRemoval: {
        id: "acc-a",
        label: "A",
        dataDirectory: "/data/acc-a",
      },
      setPendingRemoval: () => {},
      setAccountNotice: () => {},
      removeAccount: () => {},
      removeColumnsByAccount,
      addPendingDataDirectoryDeletion: () => {},
      setPendingDataDirectoryDeletions: () => {},
    }),
  );
  return { result, setActiveColumnIdState, setActiveColumn };
}

describe("アカウント削除時の選択中カラムの付け替え", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    mockRemoveWebview.mockReset();
    mockRemoveWebview.mockResolvedValue(undefined);
  });

  const columns = [
    makeColumn("a1", "acc-a", 0),
    makeColumn("b2", "acc-b", 2),
    makeColumn("b1", "acc-b", 1),
  ];

  it("選択中カラムのアカウントを削除すると残ったカラムの表示順の先頭を選択する", async () => {
    const t = setup(columns, "a1");

    await t.result.current.confirmRemoval();

    expect(t.setActiveColumnIdState).toHaveBeenCalledWith("b1");
    // アカウント管理ダイアログが開いたままなので、ここでは画面内へ配置しない
    expect(t.setActiveColumn).not.toHaveBeenCalled();
  });

  it("WebViewの破棄を待つ前に選択を付け替える", async () => {
    mockRemoveWebview.mockReturnValue(new Promise(() => {}));
    const t = setup(columns, "a1");

    void t.result.current.confirmRemoval();

    expect(t.setActiveColumnIdState).toHaveBeenCalledWith("b1");
  });

  it("選択していないアカウントを削除しても選択は変えない", async () => {
    const t = setup(columns, "b1");

    await t.result.current.confirmRemoval();

    expect(t.setActiveColumnIdState).not.toHaveBeenCalled();
  });

  it("全カラムが削除対象なら選択を無くす", async () => {
    const t = setup([makeColumn("a1", "acc-a", 0)], "a1");

    await t.result.current.confirmRemoval();

    expect(t.setActiveColumnIdState).toHaveBeenCalledWith(null);
  });

  it("WebViewの破棄を待つ前にカラムを一覧から外し、破棄が終わるまで保存先は消さない", async () => {
    mockRemoveWebview.mockReturnValue(new Promise(() => {}));
    const removeColumnsByAccount = vi.fn();
    const t = setup(columns, "a1", true, removeColumnsByAccount);

    void t.result.current.confirmRemoval();
    await Promise.resolve();

    expect(removeColumnsByAccount).toHaveBeenCalledWith("acc-a");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("デスクトップでは選択を変えない", async () => {
    const t = setup(columns, "a1", false);

    await t.result.current.confirmRemoval();

    expect(t.setActiveColumnIdState).not.toHaveBeenCalled();
  });
});
