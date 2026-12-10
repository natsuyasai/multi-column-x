import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useStartupHardwareVideoDecode } from "@/hooks/useStartupHardwareVideoDecode";

type Props = { isLoaded: boolean; enabled: boolean };

function setup(initialProps: Props) {
  return renderHook(
    ({ isLoaded, enabled }: Props) =>
      useStartupHardwareVideoDecode(isLoaded, enabled),
    { initialProps },
  );
}

describe("useStartupHardwareVideoDecode", () => {
  it("設定の読み込み前はnullを返す", () => {
    const { result } = setup({ isLoaded: false, enabled: true });
    expect(result.current).toBeNull();
  });

  it("読み込みが完了すると起動時の値を保持する", () => {
    const { result, rerender } = setup({ isLoaded: false, enabled: true });
    rerender({ isLoaded: true, enabled: true });
    expect(result.current).toBe(true);
  });

  it("その後に設定が変わっても起動時の値のまま", () => {
    const { result, rerender } = setup({ isLoaded: true, enabled: true });
    rerender({ isLoaded: true, enabled: false });
    expect(result.current).toBe(true);
  });

  it("読み込み前に設定が変わっても読み込み時点の値を保持する", () => {
    const { result, rerender } = setup({ isLoaded: false, enabled: true });
    rerender({ isLoaded: false, enabled: false });
    expect(result.current).toBeNull();
    rerender({ isLoaded: true, enabled: false });
    expect(result.current).toBe(false);
    rerender({ isLoaded: true, enabled: true });
    expect(result.current).toBe(false);
  });
});
