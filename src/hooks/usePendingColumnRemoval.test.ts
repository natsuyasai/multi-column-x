import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePendingColumnRemoval } from "@/hooks/usePendingColumnRemoval";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Column } from "@/types";

function makeColumn(id: string): Column {
  return {
    id,
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

describe("usePendingColumnRemoval", () => {
  it("削除を要求すると対象カラムが保留中として返る", () => {
    const columns = [makeColumn("a"), makeColumn("b")];
    const { result } = renderHook(() =>
      usePendingColumnRemoval(columns, vi.fn().mockResolvedValue(undefined)),
    );
    expect(result.current.pendingColumnRemoval).toBeUndefined();
    act(() => result.current.requestColumnRemoval("b"));
    expect(result.current.pendingColumnRemoval).toBe(columns[1]);
  });

  it("キャンセルすると保留が解除される", () => {
    const columns = [makeColumn("a")];
    const { result } = renderHook(() =>
      usePendingColumnRemoval(columns, vi.fn().mockResolvedValue(undefined)),
    );
    act(() => result.current.requestColumnRemoval("a"));
    act(() => result.current.cancelColumnRemoval());
    expect(result.current.pendingColumnRemoval).toBeUndefined();
  });

  it("確定すると対象のidで削除が1回呼ばれ保留が解除される", () => {
    const handleRemoveColumn = vi.fn().mockResolvedValue(undefined);
    const columns = [makeColumn("a"), makeColumn("b")];
    const { result } = renderHook(() =>
      usePendingColumnRemoval(columns, handleRemoveColumn),
    );
    act(() => result.current.requestColumnRemoval("b"));
    act(() => result.current.confirmColumnRemoval());
    expect(handleRemoveColumn).toHaveBeenCalledTimes(1);
    expect(handleRemoveColumn).toHaveBeenCalledWith("b");
    expect(result.current.pendingColumnRemoval).toBeUndefined();
  });

  it("保留が無い状態で確定しても削除は呼ばれない", () => {
    const handleRemoveColumn = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      usePendingColumnRemoval([makeColumn("a")], handleRemoveColumn),
    );
    act(() => result.current.confirmColumnRemoval());
    expect(handleRemoveColumn).not.toHaveBeenCalled();
  });

  it("保留中のカラムがcolumnsから消えるとundefinedになる", () => {
    const handleRemoveColumn = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(
      ({ columns }) => usePendingColumnRemoval(columns, handleRemoveColumn),
      { initialProps: { columns: [makeColumn("a"), makeColumn("b")] } },
    );
    act(() => result.current.requestColumnRemoval("b"));
    expect(result.current.pendingColumnRemoval?.id).toBe("b");
    rerender({ columns: [makeColumn("a")] });
    expect(result.current.pendingColumnRemoval).toBeUndefined();
  });
});
