import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useExtensionPageAccountId } from "@/hooks/useExtensionPageAccountId";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";
import type { Account, Column } from "@/types";

const accounts: Account[] = ["acc-1", "acc-2"].map((id) => ({
  id,
  label: id,
  dataDirectory: `/data/${id}`,
  color: "#000000",
  createdAt: "2026-01-01T00:00:00Z",
}));

function makeColumn(id: string, accountId: string, order: number): Column {
  return {
    id,
    accountId,
    pageType: "home",
    width: 350,
    order,
    gridRow: 1,
    gridCol: 1,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
  };
}

describe("useExtensionPageAccountId", () => {
  const columns = [makeColumn("c1", "acc-1", 0), makeColumn("c2", "acc-2", 1)];

  it("アクティブカラムのアカウントIDを返す", () => {
    const { result } = renderHook(() =>
      useExtensionPageAccountId(accounts, columns, "c2"),
    );
    expect(result.current).toBe("acc-2");
  });

  it("アクティブカラムが変わると再計算される", () => {
    const { result, rerender } = renderHook(
      ({ active }) => useExtensionPageAccountId(accounts, columns, active),
      { initialProps: { active: "c1" as string | null } },
    );
    expect(result.current).toBe("acc-1");
    rerender({ active: "c2" });
    expect(result.current).toBe("acc-2");
  });
});
