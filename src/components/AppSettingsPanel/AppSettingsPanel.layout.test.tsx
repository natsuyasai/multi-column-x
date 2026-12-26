import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, Column, GlobalSettings } from "../../types";
import { AppSettingsPanel } from "./AppSettingsPanel";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: () => "windows",
}));

const mockStoreState = {
  isMobile: false,
  accounts: [] as Account[],
  settingsSaveBlocked: false,
  savePreset: vi.fn(),
  loadPreset: vi.fn(),
  deletePreset: vi.fn(),
};

vi.mock("../../store/useAppStore", () => ({
  useAppStore: vi.fn((selector?: (s: unknown) => unknown) =>
    selector ? selector(mockStoreState) : mockStoreState,
  ),
}));

const baseGlobalSettings: GlobalSettings = {
  theme: "dark",
  customCSS: "",
  windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
  defaultAutoReloadEnabled: true,
  defaultAutoReloadInterval: 600,
  defaultShowCountdown: true,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: true,
  defaultShowCustomMenu: false,
  defaultScrollPosRestoreEnabled: false,
  defaultColumnCustomCSS: "",
  popupEscCloseEnabled: true,
  videoAutoPlayStopEnabled: true,
  imagePopupEnabled: true,
  videoPopupEnabled: true,
  mediaPreviewEnabled: false,
  mediaPreviewMaxSize: "large",
  mediaPreviewWhileInactive: false,
  mediaPreviewSound: true,
  popupWindowBoundsMode: "fixed",
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  hideAdEnabled: true,
  hideGrokButtonEnabled: false,
  apiRateLimitMonitorEnabled: true,
  autoReloadTiming: "jitter",
  autoReloadSkipWhenInactive: false,
  autoReloadSkipWhenMinimized: true,
  autoReloadSkipHiddenColumns: false,
  autoReloadAccountMaxStarts: 4,
  columnScale: "default",
  uiScale: "auto",
  language: "auto",
  useXAppForCompose: false,
  mobileSwipeAreaEnabled: true,
  mobileSwipeAreaHeight: 28,
  mobileSwipeAreaOpacity: 50,
  mobileTwoColumnEnabled: true,
  mobileColumnCount: 2,
  presets: [],
  ngWords: [],
  repostHiddenUserIds: [],
  pendingDataDirectoryDeletions: [],
  hardwareVideoDecodeEnabled: true,
  h264DownloadPromptDismissed: false,
};

const baseSettings = {
  autoReloadEnabled: true,
  autoReloadInterval: 60,
  showCountdown: true,
  hideHeaderEnabled: true,
  hideTweetInputEnabled: true,
  showCustomMenu: false,
  scrollPosRestoreEnabled: true,
  customCSS: "",
  visibleLinks: [],
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  ngWords: [],
  repostHiddenUserIds: [],
  whitelistEnabled: false,
  whitelistWords: [],
  returnToLastReadEnabled: false,
};

const columns: Column[] = [
  {
    id: "it",
    accountId: "acc-1",
    pageType: "home",
    label: "IT",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: baseSettings,
  },
];

const defaultProps = {
  settings: baseGlobalSettings,
  columns,
  accounts: [],
  onApply: vi.fn(),
  onApplyLayout: vi.fn(),
  onApplyColumnDefaults: vi.fn(),
  onReloadAllWebviews: vi.fn(),
  onLoadPreset: vi.fn().mockResolvedValue(undefined),
  onReplaceColumnsAndRecreate: vi.fn().mockResolvedValue(undefined),
  onExtensionsChanged: vi.fn(),
  extensionPageAccountId: "acc-1" as string | null,
  appVersion: "0.1.1",
  updateChecking: false,
  updateManualResult: "idle" as const,
  onCheckUpdate: vi.fn(),
  onOpenOfficialSettings: vi.fn(),
  onClose: vi.fn(),
  pendingDataDirectoryDeletionCount: 0,
  onRetryDataDirectoryDeletion: vi.fn().mockResolvedValue({ remaining: 0 }),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AppSettingsPanel カラム配置の吹き出し", () => {
  const openPopover = () => {
    render(<AppSettingsPanel {...defaultProps} />);
    fireEvent.click(
      within(screen.getByRole("navigation")).getByRole("button", {
        name: /^カラム配置/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "IT" }));
    return screen.getByRole("dialog", { name: "ITの設定" });
  };

  const expectOnlyPopoverClosed = () => {
    expect(
      screen.queryByRole("dialog", { name: "ITの設定" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "アプリ設定" }),
    ).toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  };

  it("Esc を押すと吹き出しだけが閉じ、設定画面は開いたままになる", () => {
    openPopover();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expectOnlyPopoverClosed();
  });

  it("吹き出しの外を押すと吹き出しだけが閉じ、開いたカードへフォーカスが戻る", () => {
    openPopover();

    fireEvent.click(screen.getByTestId("popover-backdrop"));

    expectOnlyPopoverClosed();
    expect(screen.getByRole("button", { name: "IT" })).toHaveFocus();
  });
});
