import { act, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutoReloadTiming } from "@/lib/autoReloadTiming";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { AppNavigationBar } from "./AppNavigationBar";

const buildProps = (
  timing: AutoReloadTiming,
): ComponentProps<typeof AppNavigationBar> => ({
  store: {
    isMobile: false,
    accounts: [],
    topBarExpanded: false,
    globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, autoReloadTiming: timing },
    apiRateLimits: {},
  },
  columnsApi: {
    columns: [],
    activeColumnId: null,
    selectColumn: vi.fn(),
    swipeState: { current: null },
    handleMoveColumnGroup: vi.fn(),
  } as unknown as ComponentProps<typeof AppNavigationBar>["columnsApi"],
  dialogHandlers: {
    handleOpenAddColumnDialog: vi.fn(),
    handleOpenAccountManager: vi.fn(),
    handleOpenAppSettings: vi.fn(),
    handleOpenLinkPopup: vi.fn(),
  },
  actions: { handleToggleTopBar: vi.fn(), handleTabAction: vi.fn() },
  navigation: {
    handleReloadAll: vi.fn(),
    handleJumpToColumn: vi.fn(),
    handleDoubleTapColumn: vi.fn(),
  },
  onComposeTweet: vi.fn(),
  onRequestColumnRemoval: vi.fn(),
  onApiRateLimitPopoverOpenChange: vi.fn(),
  onAutoReloadPausePopoverOpenChange: vi.fn(),
});

const reloadAllButton = () =>
  screen.getByTestId("icon-refresh").closest("button");

describe("AppNavigationBar の全カラム更新ボタン", () => {
  afterEach(() => {
    useAutoReloadStore.setState({ reloadAllPhase: "idle" });
  });

  it("揺らぎありで全カラム更新の受付停止中は全カラム更新ボタンが押せない状態で表示される", () => {
    useAutoReloadStore.setState({ reloadAllPhase: "cooldown" });
    render(<AppNavigationBar {...buildProps("jitter")} />);
    expect(reloadAllButton()).toBeDisabled();
  });

  it("揺らぎありでも受付中は全カラム更新ボタンが押せる", () => {
    render(<AppNavigationBar {...buildProps("jitter")} />);
    expect(reloadAllButton()).toBeEnabled();
  });

  it("厳密では受付状態が実行中でも全カラム更新ボタンが押せる", () => {
    useAutoReloadStore.setState({ reloadAllPhase: "running" });
    render(<AppNavigationBar {...buildProps("strict")} />);
    expect(reloadAllButton()).toBeEnabled();
  });

  it("受付停止が終わるとボタンが押せる状態に戻る", () => {
    useAutoReloadStore.setState({ reloadAllPhase: "running" });
    render(<AppNavigationBar {...buildProps("jitter")} />);
    expect(reloadAllButton()).toBeDisabled();
    act(() => {
      useAutoReloadStore.setState({ reloadAllPhase: "idle" });
    });
    expect(reloadAllButton()).toBeEnabled();
  });
});
