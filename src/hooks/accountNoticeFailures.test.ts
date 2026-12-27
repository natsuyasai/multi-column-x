import { invoke } from "@tauri-apps/api/core";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markColumnLost } from "@/lib/lostColumnRegistry";
import { createColumnWebview } from "@/services/columnWebview";
import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_COLUMN_SETTINGS, type Account, type Column } from "@/types";
import { useAccounts } from "./useAccounts";
import { useColumnAddition } from "./useColumnAddition";
import { usePopupWindowHandlers } from "./usePopupWindowHandlers";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/services/columnWebview", () => ({
  createColumnWebview: vi.fn(),
  removeColumnWebview: vi.fn(),
  resizeColumnWebview: vi.fn(),
}));

const mockInvoke = vi.mocked(invoke);
const mockCreateWebview = vi.mocked(createColumnWebview);

const account: Account = {
  id: "acc-1",
  label: "A",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const column: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: DEFAULT_COLUMN_SETTINGS,
};

function popupHandlers(accounts: Account[]) {
  return renderHook(() =>
    usePopupWindowHandlers({
      accounts,
      defaultAccountId: undefined,
      setShowLinkPopupDialog: () => {},
      setShowAppSettings: () => {},
      setShowOfficialSettingsDialog: () => {},
    }),
  ).result;
}

/** 通知の表示先（useAccounts の accountNotice） */
function renderAccounts() {
  return renderHook(() => useAccounts()).result;
}

beforeEach(() => {
  mockInvoke.mockReset();
  mockCreateWebview.mockReset();
  useAppStore.setState({ accounts: [], columns: [], isMobile: false });
});

describe("アカウント追加の失敗通知", () => {
  it("キャンセル以外の理由で失敗すると通知する", async () => {
    useAppStore.setState({ isMobile: true });
    mockInvoke.mockRejectedValue("timeout");
    const accounts = renderAccounts();

    await act(() => accounts.current.startAddAccount());

    expect(accounts.current.accountNotice?.title).toBe("アカウントの追加");
  });

  it("端末の戻る操作でのキャンセルは通知しない", async () => {
    useAppStore.setState({ isMobile: true });
    mockInvoke.mockRejectedValue("cancelled");
    const accounts = renderAccounts();

    await act(() => accounts.current.startAddAccount());

    expect(accounts.current.accountNotice).toBeNull();
  });
});

describe("ポップアップと投稿ウィンドウの失敗通知", () => {
  it("アカウントが無いまま投稿しようとすると通知する", () => {
    const accounts = renderAccounts();
    const popup = popupHandlers([]);

    act(() => popup.current.handleComposeTweet());

    expect(accounts.current.accountNotice?.message).toBe(
      "先にアカウントを追加してください",
    );
  });

  it("投稿ウィンドウを開けないと通知する", async () => {
    mockInvoke.mockRejectedValue("boom");
    const accounts = renderAccounts();
    const popup = popupHandlers([account]);

    await act(async () => popup.current.handleComposeTweet());

    expect(accounts.current.accountNotice?.message).toBe(
      "投稿ウィンドウを開けませんでした。",
    );
  });

  it.each(["handleSubmitLinkPopup", "handleSubmitOfficialSettings"] as const)(
    "%s はアカウントが無いと通知する",
    async (name) => {
      const accounts = renderAccounts();
      const popup = popupHandlers([]);

      await act(() => popup.current[name]("https://x.com", "acc-1"));

      expect(accounts.current.accountNotice?.message).toBe(
        "先にアカウントを追加してください",
      );
    },
  );

  it.each(["handleSubmitLinkPopup", "handleSubmitOfficialSettings"] as const)(
    "%s はウィンドウを開けないと通知する",
    async (name) => {
      mockInvoke.mockRejectedValue("invalid url");
      const accounts = renderAccounts();
      const popup = popupHandlers([account]);

      await act(() => popup.current[name]("::", "acc-1"));

      expect(accounts.current.accountNotice?.title).toBe("リンクを開く");
    },
  );
});

describe("カラム追加の失敗通知", () => {
  function columnAddition() {
    const container = document.createElement("div");
    return renderHook(() =>
      useColumnAddition({
        containerRef: { current: container },
        scrollbarRef: { current: null },
        accounts: [account],
        addColumn: (c) => useAppStore.setState({ columns: [c] }),
        setActiveColumn: async () => {},
        setColumnBounds: () => {},
      }),
    ).result;
  }

  it("カラムの表示を作れないと通知する", async () => {
    mockCreateWebview.mockRejectedValue(new Error("boom"));
    const accounts = renderAccounts();
    const add = columnAddition();

    await act(() => add.current(column));

    expect(accounts.current.accountNotice?.title).toBe("カラムの追加");
  });

  it("Android でカラムの表示を作れないと通知する", async () => {
    useAppStore.setState({ isMobile: true });
    mockCreateWebview.mockImplementation(async (c) => {
      markColumnLost(c.id);
      throw new Error("boom");
    });
    const accounts = renderAccounts();
    const add = columnAddition();

    await act(() => add.current(column));

    expect(accounts.current.accountNotice?.title).toBe("カラムの追加");
  });

  it("保存先を解決できないと追加せずに通知する", async () => {
    mockInvoke.mockRejectedValue("boom");
    const accounts = renderAccounts();
    const add = columnAddition();

    let added = true;
    await act(async () => {
      added = await add.current({ ...column, pageType: "external" });
    });

    expect(added).toBe(false);
    expect(accounts.current.accountNotice?.title).toBe("カラムの追加");
  });
});
