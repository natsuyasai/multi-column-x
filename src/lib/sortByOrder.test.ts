import { describe, it, expect } from "vitest";
import { sortByOrder } from "@/lib/columnOrder";

describe("sortByOrder", () => {
  it("order 昇順に並べた新しい配列を返し、元の配列は変更しない", () => {
    const items = [
      { id: "a", order: 2 },
      { id: "b", order: 0 },
      { id: "c", order: 1 },
    ];
    const sorted = sortByOrder(items);
    expect(sorted.map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(sorted).not.toBe(items);
  });

  it("order が同じ要素は元の相対順を保つ（安定ソート）", () => {
    const items = [
      { id: "a", order: 1 },
      { id: "b", order: 1 },
      { id: "c", order: 0 },
    ];
    expect(sortByOrder(items).map((i) => i.id)).toEqual(["c", "a", "b"]);
  });
});
