import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppColumnEvacuation } from "./useAppColumnEvacuation";

const evacuation = vi.hoisted(() => ({ anyDialogOpen: [] as boolean[] }));

vi.mock("@/hooks/useColumnWebviewEvacuation", () => ({
  useColumnWebviewEvacuation: (args: { anyDialogOpen: boolean }) => {
    evacuation.anyDialogOpen.push(args.anyDialogOpen);
  },
}));

function render(overrides: Record<string, unknown>) {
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
    autoReloadPausePopoverOpen: false,
    resolvedTheme: "dark",
    ...overrides,
  };
  // 必要な項目だけを持つ最小のスタブ
  return renderHook(() => useAppColumnEvacuation(args as never)).result.current;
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

  const startup = {
    updater: { available: null },
    whatsNew: { selection: null },
    h264Setup: { isDialogOpen: false },
  };
  const accountsApi = {
    pendingAccountName: null,
    pendingRemoval: null,
    accountNotice: null,
  };

  it.each([
    ["カラムの削除の確認", { columnRemovalOpen: true }],
    [
      "アカウントの削除の確認",
      { accountsApi: { ...accountsApi, pendingRemoval: {} } },
    ],
    [
      "アカウント名の入力",
      { accountsApi: { ...accountsApi, pendingAccountName: {} } },
    ],
    ["更新の通知", { startup: { ...startup, updater: { available: {} } } }],
    ["更新内容", { startup: { ...startup, whatsNew: { selection: {} } } }],
    [
      "H.264 の案内",
      { startup: { ...startup, h264Setup: { isDialogOpen: true } } },
    ],
  ])("%s が開いている間はダイアログ表示中と判定する", (_name, overrides) => {
    expect(render(overrides)).toBe(true);
  });

  it("どのダイアログも開いていなければダイアログ表示中と判定しない", () => {
    expect(render({})).toBe(false);
  });
});
