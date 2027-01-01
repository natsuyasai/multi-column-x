import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AccountsController,
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import { useAppBootstrap } from "@/hooks/useAppBootstrap";
import { useAppStartup } from "@/hooks/useAppStartup";
import { useAppUpdater } from "@/hooks/useAppUpdater";
import { useH264Setup } from "@/hooks/useH264Setup";
import { usePendingDataDirectoryCleanup } from "@/hooks/usePendingDataDirectoryCleanup";
import { useWhatsNew } from "@/hooks/useWhatsNew";

vi.mock("@tauri-apps/plugin-os", () => ({ platform: vi.fn(() => "android") }));
vi.mock("@/hooks/useAppBootstrap", () => ({ useAppBootstrap: vi.fn() }));
vi.mock("@/hooks/useAppUpdater", () => ({ useAppUpdater: vi.fn() }));
vi.mock("@/hooks/useWhatsNew", () => ({ useWhatsNew: vi.fn() }));
vi.mock("@/hooks/useH264Setup", () => ({ useH264Setup: vi.fn() }));
vi.mock("@/hooks/usePendingDataDirectoryCleanup", () => ({
  usePendingDataDirectoryCleanup: vi.fn(),
}));
vi.mock("@/hooks/usePlatformAttribute", () => ({
  usePlatformAttribute: vi.fn(),
}));
vi.mock("@/hooks/useNativeWayland", () => ({ useNativeWayland: vi.fn() }));
vi.mock("@/hooks/useStartupValue", () => ({
  useStartupValue: vi.fn(() => false),
}));
vi.mock("@/hooks/useUiScale", () => ({ useUiScale: vi.fn(() => 1) }));
vi.mock("@/lib/androidBackHandler", () => ({
  installAndroidBackBridge: vi.fn(),
}));
vi.mock("@/services/releasePage", () => ({ openReleasePage: vi.fn() }));

function render(isLoaded = true) {
  const store = {
    globalSettings: { uiScale: "auto" },
    isMobile: true,
    isLoaded,
    topBarExpanded: false,
  } as unknown as AppStoreState;
  const columnsApi = { columns: [] } as unknown as ColumnsController;
  const accountsApi = {
    retryPendingDataDirectoryDeletions: vi.fn(),
  } as unknown as AccountsController;
  return renderHook(() =>
    useAppStartup({ store, columnsApi, accountsApi, topBarHeight: 32 }),
  );
}

describe("useAppStartup（起動時の更新確認・案内のゲート）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 表示されるカラムは作り終えたが、全カラムの作成は終わっていない（Android の起動途中）
    vi.mocked(useAppBootstrap).mockReturnValue({
      columnsRestored: false,
      visibleColumnsReady: true,
      appVersion: "1.0.0",
    });
  });

  it("設定の読み込み前は起動時の更新の確認と更新内容の表示を始めない", () => {
    vi.mocked(useAppBootstrap).mockReturnValue({
      columnsRestored: false,
      visibleColumnsReady: false,
      appVersion: "1.0.0",
    });
    render(false);
    expect(vi.mocked(useAppUpdater).mock.calls[0][1]).toBe(false);
    expect(vi.mocked(useWhatsNew).mock.calls[0][0]).toBe(false);
    expect(vi.mocked(useH264Setup).mock.calls[0][0]).toBe(false);
  });

  it("起動時の更新の確認と更新内容の表示はカラムの作成を待たずに設定の読み込み後に始める", () => {
    vi.mocked(useAppBootstrap).mockReturnValue({
      columnsRestored: false,
      visibleColumnsReady: false,
      appVersion: "1.0.0",
    });
    render();
    expect(vi.mocked(useAppUpdater).mock.calls[0][1]).toBe(true);
    expect(vi.mocked(useWhatsNew).mock.calls[0][0]).toBe(true);
    expect(vi.mocked(useH264Setup).mock.calls[0][0]).toBe(true);
  });

  it("残っているデータフォルダの削除は全カラムの作成が終わるまで始めない", () => {
    render();
    expect(vi.mocked(usePendingDataDirectoryCleanup).mock.calls[0][0]).toBe(
      false,
    );
  });
});
