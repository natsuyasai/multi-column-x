import { describe, expect, it } from "vitest";
import type { ColumnBounds } from "@/lib/gridLayout";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import type { Column } from "@/types";
import {
  publishMobileVisibleColumns,
  resolveRestoreTarget,
  splitByVisibility,
} from "./mobileColumnActivation";

function column(id: string): Column {
  return { id } as Column;
}

function bounds(x: number): ColumnBounds {
  return { x, y: 0, width: 100, height: 100 };
}

describe("splitByVisibility", () => {
  it("x が負のカラムは非表示に、0 以上のカラムは表示に分けられる", () => {
    const columns = [column("a"), column("b"), column("c")];
    const layout = { a: bounds(-99999), b: bounds(0), c: bounds(200) };

    const { hidden, shown } = splitByVisibility(columns, layout, "b");

    expect(hidden.map((c) => c.id)).toEqual(["a"]);
    expect(shown.map((c) => c.id)).toEqual(["c", "b"]);
  });

  it("表示カラムではアクティブカラムが最後になり、他の相対順は保たれる", () => {
    const columns = [column("a"), column("b"), column("c")];
    const layout = { a: bounds(0), b: bounds(100), c: bounds(200) };

    const { shown } = splitByVisibility(columns, layout, "a");

    expect(shown.map((c) => c.id)).toEqual(["b", "c", "a"]);
  });

  it("アクティブカラムが表示対象に無いときは並び順を変えない", () => {
    const columns = [column("a"), column("b")];
    const layout = { a: bounds(0), b: bounds(100) };

    const { hidden, shown } = splitByVisibility(columns, layout, "z");

    expect(hidden).toEqual([]);
    expect(shown.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("resolveRestoreTarget", () => {
  it("保存済みIDのカラムがあればそのカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, "b")?.id).toBe("b");
  });

  it("保存済みIDのカラムが無ければ先頭のカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, "missing")?.id).toBe("a");
  });

  it("保存済みIDが無ければ先頭のカラムを返す", () => {
    const sorted = [column("a"), column("b")];
    expect(resolveRestoreTarget(sorted, null)?.id).toBe("a");
  });

  it("カラムが無ければ undefined を返す", () => {
    expect(resolveRestoreTarget([], "a")).toBeUndefined();
  });
});

describe("publishMobileVisibleColumns", () => {
  it("レイアウト結果のx座標が0以上のカラムだけを表示中としてストアへ書く", () => {
    useAutoReloadStore.getState().setVisibleColumnIds(null);
    publishMobileVisibleColumns({
      a: bounds(0),
      b: bounds(-9999),
      c: bounds(450),
    });
    expect([...useAutoReloadStore.getState().visibleColumnIds!].sort()).toEqual(
      ["a", "c"],
    );
  });
});
