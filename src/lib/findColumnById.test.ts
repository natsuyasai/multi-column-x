import { describe, expect, it } from "vitest";
import { findColumnById } from "@/lib/findColumnById";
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

describe("findColumnById", () => {
  it("idがnullならundefinedを返す", () => {
    expect(findColumnById([makeColumn("a")], null)).toBeUndefined();
  });

  it("idが一致するカラムを返す", () => {
    const target = makeColumn("b");
    expect(findColumnById([makeColumn("a"), target], "b")).toBe(target);
  });

  it("存在しないidならundefinedを返す", () => {
    expect(findColumnById([makeColumn("a")], "zzz")).toBeUndefined();
  });
});
