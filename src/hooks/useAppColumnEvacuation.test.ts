import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppColumnEvacuation } from "./useAppColumnEvacuation";

const evacuation = vi.hoisted(() => ({ anyDialogOpen: [] as boolean[] }));

vi.mock("@/hooks/useColumnWebviewEvacuation", () => ({
  useColumnWebviewEvacuation: (args: { anyDialogOpen: boolean }) => {
    evacuation.anyDialogOpen.push(args.anyDialogOpen);
  },
}));

function render(overrides: { autoReloadPausePopoverOpen: boolean }) {
  const args = {
    store: {
      topBarExpanded: false,
      isMobile: false,
      globalSettings: {},
      settingsLoadNotice: null,
    },
    columnsApi: {
      setDialogOpen: vi.fn(),
      hideColumnWebviews: vi.fn(),
      recalculateAllBounds: vi.fn(),
    },
    accountsApi: {
      pendingAccountName: null,
      pendingRemoval: null,
      accountNotice: null,
    },
    startup: {
      updater: { available: null },
      whatsNew: { selection: null },
      h264Setup: { isDialogOpen: false },
      uiScaleFactor: 1,
      columnsRestored: true,
      visibleColumnsReady: true,
    },
    dialogOpen: false,
    columnRemovalOpen: false,
    apiRateLimitPopoverOpen: false,
    resolvedTheme: "dark",
    ...overrides,
  };
  // 必要な項目だけを持つ最小のスタブ
  renderHook(() => useAppColumnEvacuation(args as never));
}

describe("useAppColumnEvacuation", () => {
  beforeEach(() => {
    evacuation.anyDialogOpen = [];
  });

  it("自動更新の停止中のポップオーバーが開いている間はカラムを退避させる", () => {
    render({ autoReloadPausePopoverOpen: true });
    expect(evacuation.anyDialogOpen[evacuation.anyDialogOpen.length - 1]).toBe(
      true,
    );
  });

  it("自動更新の停止中のポップオーバーが閉じていれば退避させない", () => {
    render({ autoReloadPausePopoverOpen: false });
    expect(evacuation.anyDialogOpen[evacuation.anyDialogOpen.length - 1]).toBe(
      false,
    );
  });
});
