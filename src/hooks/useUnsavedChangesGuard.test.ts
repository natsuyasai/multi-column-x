import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useUnsavedChangesGuard } from "./useUnsavedChangesGuard";

describe("useUnsavedChangesGuard", () => {
  it("未適用の変更がないときは確認を出さずに onClose を呼ぶ", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(false, onClose));

    act(() => result.current.requestClose());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(result.current.confirmOpen).toBe(false);
  });

  it("未適用の変更があるときは onClose を呼ばず確認を表示する", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(true, onClose));

    act(() => result.current.requestClose());

    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.confirmOpen).toBe(true);
  });

  it("確認で破棄を選ぶと確認を閉じて onClose を呼ぶ", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(true, onClose));
    act(() => result.current.requestClose());

    act(() => result.current.confirmDiscard());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(result.current.confirmOpen).toBe(false);
  });

  it("確認で戻るを選ぶと onClose を呼ばず確認だけ閉じる", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(true, onClose));
    act(() => result.current.requestClose());

    act(() => result.current.cancelConfirm());

    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.confirmOpen).toBe(false);
  });

  it("requestLeave の確認で破棄を選ぶと onClose ではなく指定した離脱先を呼ぶ", () => {
    const onClose = vi.fn();
    const leave = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(true, onClose));

    act(() => result.current.requestLeave(leave));
    expect(result.current.confirmOpen).toBe(true);
    expect(leave).not.toHaveBeenCalled();
    act(() => result.current.confirmDiscard());

    expect(leave).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("requestLeave の確認で戻るを選ぶと離脱先を呼ばず、次の閉じる操作は onClose を呼ぶ", () => {
    const onClose = vi.fn();
    const leave = vi.fn();
    const { result } = renderHook(() => useUnsavedChangesGuard(true, onClose));

    act(() => result.current.requestLeave(leave));
    act(() => result.current.cancelConfirm());
    act(() => result.current.requestClose());
    act(() => result.current.confirmDiscard());

    expect(leave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
