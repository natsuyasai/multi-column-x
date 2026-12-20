import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMobileSwipeBarSync } from "@/hooks/useMobileSwipeBarSync";
import { updateMobileSwipeBar } from "@/services/columnWebview";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";

vi.mock("@/services/columnWebview", () => ({
  updateMobileSwipeBar: vi.fn(async () => {}),
}));

const mockUpdate = vi.mocked(updateMobileSwipeBar);

function render(visibleColumnsReady: boolean, isMobile = true) {
  return renderHook(
    (props: { ready: boolean }) =>
      useMobileSwipeBarSync({
        isMobile,
        visibleColumnsReady: props.ready,
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          mobileSwipeAreaEnabled: true,
          mobileSwipeAreaOpacity: 0.5,
        },
        anyDialogOpen: false,
        resolvedTheme: "dark",
      }),
    { initialProps: { ready: visibleColumnsReady } },
  );
}

describe("useMobileSwipeBarSync（起動時のゲート）", () => {
  beforeEach(() => {
    mockUpdate.mockClear();
  });

  it("表示されるカラムの作成が終わるまではスワイプバーを同期しない", () => {
    render(false);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("表示されるカラムの作成が終わるとスワイプバーを表示する", () => {
    const { rerender } = render(false);
    rerender({ ready: true });
    expect(mockUpdate).toHaveBeenCalled();
    expect(mockUpdate.mock.calls[0][0]).toBe(true);
  });

  it("デスクトップでは同期しない", () => {
    render(true, false);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
