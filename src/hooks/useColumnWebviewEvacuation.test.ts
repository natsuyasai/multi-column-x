import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useColumnWebviewEvacuation } from "@/hooks/useColumnWebviewEvacuation";
import { useMobileSwipeBarSync } from "@/hooks/useMobileSwipeBarSync";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";

vi.mock("@/hooks/useMobileSwipeBarSync", () => ({
  useMobileSwipeBarSync: vi.fn(),
}));

const syncMobileSwipeBar = vi.fn();
const setDialogOpen = vi.fn();
const hideColumnWebviews = vi.fn();
const recalculateAllBounds = vi.fn();

type Props = {
  anyDialogOpen: boolean;
  topBarExpanded: boolean;
  uiScaleFactor: number;
  columnsRestored: boolean;
  visibleColumnsReady: boolean;
};

const baseProps: Props = {
  anyDialogOpen: false,
  topBarExpanded: false,
  uiScaleFactor: 1,
  columnsRestored: true,
  visibleColumnsReady: true,
};

function setup(initialProps: Props = baseProps) {
  const rendered = renderHook(
    (props: Props) =>
      useColumnWebviewEvacuation({
        ...props,
        isMobile: false,
        globalSettings: DEFAULT_GLOBAL_SETTINGS,
        resolvedTheme: "dark",
        setDialogOpen,
        hideColumnWebviews,
        recalculateAllBounds,
      }),
    { initialProps },
  );
  // 初回マウント時の anyDialogOpen effect の呼び出しは検証対象外なので消す
  setDialogOpen.mockClear();
  hideColumnWebviews.mockClear();
  recalculateAllBounds.mockClear();
  syncMobileSwipeBar.mockClear();
  return rendered;
}

describe("useColumnWebviewEvacuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useMobileSwipeBarSync).mockReturnValue(syncMobileSwipeBar);
  });

  it("ダイアログが開くとダイアログ状態を通知してカラムWebViewを退避する", () => {
    const { rerender } = setup();
    rerender({ ...baseProps, anyDialogOpen: true });
    expect(setDialogOpen).toHaveBeenCalledWith(true);
    expect(hideColumnWebviews).toHaveBeenCalledTimes(1);
    expect(recalculateAllBounds).not.toHaveBeenCalled();
    expect(syncMobileSwipeBar).toHaveBeenCalledTimes(1);
  });

  it("ダイアログが閉じるとダイアログ状態を解除してbounds を再計算する", () => {
    const { rerender } = setup({ ...baseProps, anyDialogOpen: true });
    rerender({ ...baseProps, anyDialogOpen: false });
    expect(setDialogOpen).toHaveBeenCalledWith(false);
    expect(recalculateAllBounds).toHaveBeenCalledTimes(1);
    expect(hideColumnWebviews).not.toHaveBeenCalled();
  });

  it("ダイアログ表示中にtopBarExpandedが変わってもboundsを再計算しない", () => {
    const { rerender } = setup({ ...baseProps, anyDialogOpen: true });
    rerender({ ...baseProps, anyDialogOpen: true, topBarExpanded: true });
    expect(recalculateAllBounds).not.toHaveBeenCalled();
  });

  it("ダイアログ非表示でtopBarExpandedが変わるとboundsを再計算する", () => {
    const { rerender } = setup();
    rerender({ ...baseProps, topBarExpanded: true });
    expect(recalculateAllBounds).toHaveBeenCalledTimes(1);
  });

  it("カラム復元前にuiScaleFactorが変わってもboundsを再計算しない", () => {
    const { rerender } = setup({ ...baseProps, columnsRestored: false });
    rerender({ ...baseProps, columnsRestored: false, uiScaleFactor: 1.5 });
    expect(recalculateAllBounds).not.toHaveBeenCalled();
    expect(syncMobileSwipeBar).not.toHaveBeenCalled();
  });

  it("復元後かつダイアログ非表示でuiScaleFactorが変わるとboundsを再計算しスワイプバーを同期する", () => {
    const { rerender } = setup();
    rerender({ ...baseProps, uiScaleFactor: 1.5 });
    expect(recalculateAllBounds).toHaveBeenCalledTimes(1);
    expect(syncMobileSwipeBar).toHaveBeenCalledTimes(1);
  });

  it("スワイプバーの同期には全カラムの復元ではなく表示カラムの準備の状態を渡す", () => {
    setup({ ...baseProps, columnsRestored: false, visibleColumnsReady: true });
    const args = vi.mocked(useMobileSwipeBarSync).mock.calls[0][0];
    expect(args.visibleColumnsReady).toBe(true);
  });

  it("表示カラムの準備が終わるまではスワイプバーの同期に未準備を渡す", () => {
    setup({ ...baseProps, columnsRestored: false, visibleColumnsReady: false });
    const args = vi.mocked(useMobileSwipeBarSync).mock.calls[0][0];
    expect(args.visibleColumnsReady).toBe(false);
  });
});
