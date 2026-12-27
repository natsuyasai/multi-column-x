import { act, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { resetColumnRebuildQueue } from "@/hooks/columnRebuildQueue";
import { useAccounts } from "@/hooks/useAccounts";
import { useColumns } from "@/hooks/useColumns";
import { useAppStore } from "@/store/useAppStore";
import {
  DEFAULT_COLUMN_SETTINGS,
  DEFAULT_GLOBAL_SETTINGS,
  type Column,
} from "@/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd !== "load_settings") return undefined;
    const { accounts, columns, globalSettings } = useAppStore.getState();
    return {
      settings: { accounts, columns, globalSettings },
      loadFailed: false,
      backupPath: null,
    };
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "windows"),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));
vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn().mockResolvedValue(undefined),
}));

// App が描画されるたびに必ず描画される子で、App 全体の再描画の回数を数える
const appRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/components/AppSettingsDialogs/AppSettingsDialogs", () => ({
  AppSettingsDialogs: () => {
    appRenders.count += 1;
    return null;
  },
}));

const column: Column = {
  id: "col-1",
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order: 0,
  gridRow: 1,
  gridCol: 1,
  heightMode: "auto",
  settings: { ...DEFAULT_COLUMN_SETTINGS },
};

function reportRateLimit() {
  useAppStore.getState().setApiRateLimit("acc-1", {
    bucketKey: "HomeTimeline",
    limit: 500,
    remaining: 1,
    reset: Math.floor(Date.now() / 1000) + 600,
    updatedAt: Date.now(),
  });
}

describe("頻繁に変わる状態の更新と再描画", () => {
  beforeEach(() => {
    resetColumnRebuildQueue();
    useAppStore.setState({
      accounts: [
        {
          id: "acc-1",
          label: "アカウントA",
          dataDirectory: "/data/acc-1",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      columns: [column],
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        language: "ja",
        apiRateLimitMonitorEnabled: true,
      },
      isLoaded: true,
      isMobile: false,
      topBarExpanded: false,
      unreadCounts: {},
      apiRateLimits: {},
    });
  });

  it("API レート制限と未読数が変わっても App 全体は再描画されない", async () => {
    render(<App />);
    await act(async () => {});
    const before = appRenders.count;

    act(() => {
      reportRateLimit();
      useAppStore.getState().setUnreadCount("col-1", 7);
    });

    expect(appRenders.count).toBe(before);
  });

  it("未読数と API レート制限の変化は画面の表示に反映される", async () => {
    render(<App />);
    await act(async () => {});
    const indicator = screen.getByRole("button", { name: /APIレート制限/ });
    const before = indicator.className;
    expect(screen.queryByTestId("unread-badge")).not.toBeInTheDocument();

    act(() => {
      reportRateLimit();
      useAppStore.getState().setUnreadCount("col-1", 7);
    });

    expect(screen.getByTestId("unread-badge")).toBeInTheDocument();
    expect(indicator.className).not.toBe(before);
  });

  it("App が使う状態が変わると App は再描画される", async () => {
    render(<App />);
    await act(async () => {});
    const before = appRenders.count;

    act(() => useAppStore.getState().setTopBarExpanded(true));

    expect(appRenders.count).toBeGreaterThan(before);
  });

  it.each([
    ["useColumns", useColumns],
    ["useAccounts", useAccounts],
  ])("%s は使わない状態の更新では再描画されない", (_name, hook) => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return hook();
    });
    const before = renders;

    act(() => {
      reportRateLimit();
      useAppStore.getState().setUnreadCount("col-1", 7);
    });
    expect(renders).toBe(before);

    act(() => useAppStore.setState({ columns: [], accounts: [] }));
    expect(renders).toBeGreaterThan(before);
    expect(result.current).toMatchObject({});
  });
});
