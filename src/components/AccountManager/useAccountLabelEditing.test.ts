import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Account } from "@/types";
import { useAccountLabelEditing } from "./useAccountLabelEditing";

const account: Account = {
  id: "acc-1",
  label: "アカウントA",
  dataDirectory: "/data/a",
  color: "#1d9bf0",
  createdAt: "2026-05-02T00:00:00Z",
};

describe("useAccountLabelEditing", () => {
  it("編集を始めると編集中のアカウントと現在の表示名が入る", () => {
    const { result } = renderHook(() => useAccountLabelEditing(vi.fn()));
    act(() => result.current.startEditing(account));
    expect(result.current.editingId).toBe("acc-1");
    expect(result.current.draftLabel).toBe("アカウントA");
  });

  it("保存すると前後の空白を除いた表示名で更新し編集を終える", () => {
    const onUpdate = vi.fn();
    const { result } = renderHook(() => useAccountLabelEditing(onUpdate));
    act(() => result.current.startEditing(account));
    act(() => result.current.setDraftLabel("  新しい名前  "));
    act(() => result.current.saveEditing("acc-1"));
    expect(onUpdate).toHaveBeenCalledWith("acc-1", { label: "新しい名前" });
    expect(result.current.editingId).toBeNull();
    expect(result.current.draftLabel).toBe("");
  });

  it("空白だけの表示名で保存すると更新せずに編集を終える", () => {
    const onUpdate = vi.fn();
    const { result } = renderHook(() => useAccountLabelEditing(onUpdate));
    act(() => result.current.startEditing(account));
    act(() => result.current.setDraftLabel("   "));
    act(() => result.current.saveEditing("acc-1"));
    expect(onUpdate).not.toHaveBeenCalled();
    expect(result.current.editingId).toBeNull();
  });

  it("キャンセルすると更新せずに編集を終え入力中の名前を捨てる", () => {
    const onUpdate = vi.fn();
    const { result } = renderHook(() => useAccountLabelEditing(onUpdate));
    act(() => result.current.startEditing(account));
    act(() => result.current.cancelEditing());
    expect(onUpdate).not.toHaveBeenCalled();
    expect(result.current.editingId).toBeNull();
    expect(result.current.draftLabel).toBe("");
  });
});
