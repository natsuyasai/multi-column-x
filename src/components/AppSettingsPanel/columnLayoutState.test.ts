import { describe, expect, it } from "vitest";
import {
  createLayoutState,
  positionOf,
  moveLane,
  addLane,
  removeLane,
  appendToLane,
  swapCards,
  unassignCard,
  setCardHeight,
  diffLayout,
  applyLayoutToColumns,
  parseHeightInput,
  moveFilledLane,
} from "@/components/AppSettingsPanel/columnLayoutState";
import type { Column } from "@/types";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";

function column(
  id: string,
  gridCol: number,
  gridRow: number,
  overrides: Partial<Column> = {},
): Column {
  return {
    id,
    accountId: "acc-1",
    pageType: "home",
    width: 350,
    order: 0,
    gridCol,
    gridRow,
    heightMode: "auto",
    settings: DEFAULT_COLUMN_SETTINGS,
    ...overrides,
  };
}

function cardIds(state: { lanes: { cardIds: string[] }[] }): string[][] {
  return state.lanes.map((l) => l.cardIds);
}

describe("createLayoutState", () => {
  it("割当済みのカラムを列番号の列に行の順で並べる", () => {
    const state = createLayoutState([
      column("b", 2, 2),
      column("c", 2, 1),
      column("a", 1, 1),
    ]);
    expect(cardIds(state)).toEqual([["a"], ["c", "b"]]);
  });

  it("同じ位置に重なったカラムは全件をorder順に並べ、飛んだ行は詰める", () => {
    const state = createLayoutState([
      column("second", 1, 1, { order: 1 }),
      column("first", 1, 1, { order: 0 }),
      column("gap", 2, 3, { order: 2 }),
    ]);
    expect(cardIds(state)).toEqual([["first", "second"], ["gap"]]);
  });

  it("行か列が1未満のカラムは未割当にする", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("u1", 0, 0),
      column("u2", 2, 0),
    ]);
    expect(cardIds(state)).toEqual([["a"]]);
    expect(state.unassigned).toEqual(["u1", "u2"]);
  });

  it("割当済みのカラムが無くても列を1つ持つ", () => {
    const state = createLayoutState([column("u", 0, 0)]);
    expect(cardIds(state)).toEqual([[]]);
  });

  it("全カラムの高さ設定を写し取る", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("u", 0, 0, {
        heightMode: "fixed",
        heightValue: 30,
        heightUnit: "%",
      }),
    ]);
    expect(state.heights).toEqual({
      a: { heightMode: "auto" },
      u: { heightMode: "fixed", heightValue: 30, heightUnit: "%" },
    });
  });
});

describe("positionOf", () => {
  it("列と行を1始まりで返し、未割当はnullを返す", () => {
    const state = createLayoutState([
      column("a", 2, 1),
      column("b", 2, 2),
      column("u", 0, 0),
    ]);
    expect(positionOf(state, "b")).toEqual({ col: 2, row: 2 });
    expect(positionOf(state, "u")).toBeNull();
  });
});

describe("moveLane", () => {
  it("列を中のカラムごと移動し、間の列を順にずらす（空の列も対象）", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 3, 1),
      column("c", 3, 2),
    ]);
    const moved = moveLane(state, 2, 0);
    expect(cardIds(moved)).toEqual([["b", "c"], ["a"], []]);
    expect(moved.lanes.map((l) => l.key)).toEqual([
      state.lanes[2].key,
      state.lanes[0].key,
      state.lanes[1].key,
    ]);
  });

  it.each([
    [0, 0],
    [-1, 0],
    [2, 0],
    [0, -1],
    [0, 2],
  ])("同じ位置や範囲外(%i→%i)の移動は同じ状態を返す", (from, to) => {
    const state = createLayoutState([column("a", 1, 1), column("b", 2, 1)]);
    expect(moveLane(state, from, to)).toBe(state);
  });
});

describe("addLane", () => {
  it("右端に重複しないkeyの空の列を追加する", () => {
    const state = createLayoutState([column("a", 1, 1)]);
    const added = addLane(addLane(state));
    expect(cardIds(added)).toEqual([["a"], [], []]);
    expect(new Set(added.lanes.map((l) => l.key)).size).toBe(3);
  });
});

describe("removeLane", () => {
  it("列を削除するとカードは未割当の末尾へ移り、右の列が詰まる", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 2, 1),
      column("c", 2, 2),
      column("d", 3, 1),
      column("u", 0, 0),
    ]);
    const removed = removeLane(state, 1);
    expect(cardIds(removed)).toEqual([["a"], ["d"]]);
    expect(removed.unassigned).toEqual(["u", "b", "c"]);
  });

  it("列が1つなら削除せず同じ状態を返す", () => {
    const state = createLayoutState([column("a", 1, 1)]);
    expect(removeLane(state, 0)).toBe(state);
  });

  it.each([-1, 2])("範囲外(%i)の列の削除は同じ状態を返す", (index) => {
    const state = createLayoutState([column("a", 1, 1), column("b", 2, 1)]);
    expect(removeLane(state, index)).toBe(state);
  });
});

describe("appendToLane", () => {
  it("別の列のカードを列の末尾へ移し、元の列は行が詰まる", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 1, 2),
      column("c", 2, 1),
    ]);
    const next = appendToLane(state, "a", 1);
    expect(cardIds(next)).toEqual([["b"], ["c", "a"]]);
    expect(positionOf(next, "b")).toEqual({ col: 1, row: 1 });
  });

  it("未割当のカードを列の末尾へ割り当てる", () => {
    const state = createLayoutState([column("a", 1, 1), column("u", 0, 0)]);
    const next = appendToLane(state, "u", 0);
    expect(cardIds(next)).toEqual([["a", "u"]]);
    expect(next.unassigned).toEqual([]);
  });

  it.each([
    ["範囲外の列", "a", 5],
    ["すでに末尾にある列", "b", 0],
    ["存在しないカード", "x", 0],
  ])("%sへの追加は同じ状態を返す", (_, id, laneIndex) => {
    const state = createLayoutState([column("a", 1, 1), column("b", 1, 2)]);
    expect(appendToLane(state, id, laneIndex)).toBe(state);
  });
});

describe("swapCards", () => {
  it("2枚のカードの列と行を入れ替える", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 2, 1),
      column("c", 2, 2),
    ]);
    expect(cardIds(swapCards(state, "a", "c"))).toEqual([["c"], ["b", "a"]]);
  });

  it("未割当のカードを重ねると重ねられた側が未割当になる", () => {
    const state = createLayoutState([column("a", 1, 1), column("u", 0, 0)]);
    const next = swapCards(state, "u", "a");
    expect(cardIds(next)).toEqual([["u"]]);
    expect(next.unassigned).toEqual(["a"]);
  });

  it.each([
    ["同じカード同士", "a", "a"],
    ["存在しないカードと", "a", "x"],
    ["存在しないカードから", "x", "a"],
    ["未割当同士", "u", "v"],
  ])("%sの入れ替えは同じ状態を返す", (_, activeId, targetId) => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("u", 0, 0),
      column("v", 0, 0),
    ]);
    expect(swapCards(state, activeId, targetId)).toBe(state);
  });
});

describe("unassignCard", () => {
  it("カードを列から外して未割当の末尾へ移す", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 1, 2),
      column("u", 0, 0),
    ]);
    const next = unassignCard(state, "a");
    expect(cardIds(next)).toEqual([["b"]]);
    expect(next.unassigned).toEqual(["u", "a"]);
  });

  it.each([
    ["未割当", "u"],
    ["存在しない", "x"],
  ])("%sカードの解除は同じ状態を返す", (_, id) => {
    const state = createLayoutState([column("a", 1, 1), column("u", 0, 0)]);
    expect(unassignCard(state, id)).toBe(state);
  });
});

describe("setCardHeight", () => {
  it("指定したカードの高さだけを置き換える", () => {
    const state = createLayoutState([column("a", 1, 1), column("b", 1, 2)]);
    const next = setCardHeight(state, "a", {
      heightMode: "fixed",
      heightValue: 500,
      heightUnit: "px",
    });
    expect(next.heights).toEqual({
      a: { heightMode: "fixed", heightValue: 500, heightUnit: "px" },
      b: { heightMode: "auto" },
    });
  });

  it.each([
    ["同じ高さの指定", "a"],
    ["存在しないカードの指定", "x"],
  ])("%sは同じ状態を返す", (_, id) => {
    const state = createLayoutState([column("a", 1, 1)]);
    expect(setCardHeight(state, id, { heightMode: "auto" })).toBe(state);
  });
});

describe("diffLayout", () => {
  it("開いた時点から何も変えていなければ空になる", () => {
    const state = createLayoutState([column("a", 1, 1), column("u", 0, 0)]);
    expect(diffLayout(state, state)).toEqual({});
  });

  it("移動したカードに開いた時点の位置を持たせる", () => {
    const initial = createLayoutState([column("a", 1, 1), column("b", 2, 1)]);
    const current = appendToLane(initial, "a", 1);
    expect(diffLayout(initial, current)).toEqual({
      a: { origin: { col: 1, row: 1 }, moved: true, heightChanged: false },
    });
  });

  it("高さの方式を変えたカードは高さの変更になる", () => {
    const initial = createLayoutState([column("a", 1, 1)]);
    const current = setCardHeight(initial, "a", { heightMode: "fixed" });
    expect(diffLayout(initial, current)).toEqual({
      a: { origin: { col: 1, row: 1 }, moved: false, heightChanged: true },
    });
  });

  it.each([
    ["値", { heightValue: 500, heightUnit: "px" as const }],
    ["単位", { heightValue: 30, heightUnit: "%" as const }],
  ])("固定高さの%sを変えると高さの変更になる", (_, spec) => {
    const initial = createLayoutState([
      column("a", 1, 1, {
        heightMode: "fixed",
        heightValue: 30,
        heightUnit: "px",
      }),
    ]);
    const current = setCardHeight(initial, "a", {
      heightMode: "fixed",
      ...spec,
    });
    expect(diffLayout(initial, current).a?.heightChanged).toBe(true);
  });

  it("均等のカードに残った値と単位の違いは無視する", () => {
    const initial = createLayoutState([
      column("a", 1, 1, { heightValue: 500, heightUnit: "px" }),
    ]);
    const current = setCardHeight(initial, "a", { heightMode: "auto" });
    expect(diffLayout(initial, current)).toEqual({});
  });

  it("値と単位が未設定の固定高さは既定値と同じとみなす", () => {
    const initial = createLayoutState([
      column("a", 1, 1, { heightMode: "fixed" }),
    ]);
    const current = setCardHeight(initial, "a", {
      heightMode: "fixed",
      heightValue: 400,
      heightUnit: "px",
    });
    expect(diffLayout(initial, current)).toEqual({});
  });

  it("列の移動で列番号がずれたカラムもすべて変更に数える", () => {
    const initial = createLayoutState([
      column("home", 1, 1),
      column("main", 2, 1),
      column("notify", 2, 2),
      column("it", 3, 1),
    ]);
    const changes = diffLayout(initial, moveLane(initial, 2, 0));
    expect(Object.keys(changes).sort()).toEqual([
      "home",
      "it",
      "main",
      "notify",
    ]);
  });

  it("空の列を追加しただけでは変更にならない", () => {
    const initial = createLayoutState([column("a", 1, 1)]);
    expect(diffLayout(initial, addLane(initial))).toEqual({});
  });

  it("未割当から割り当てたカードの開いた時点の位置はnullになる", () => {
    const initial = createLayoutState([column("a", 1, 1), column("u", 0, 0)]);
    const current = appendToLane(initial, "u", 0);
    expect(diffLayout(initial, current)).toEqual({
      u: { origin: null, moved: true, heightChanged: false },
    });
  });

  it("割り当てを解除したカードは移動になる", () => {
    const initial = createLayoutState([column("a", 1, 1)]);
    const current = unassignCard(initial, "a");
    expect(diffLayout(initial, current).a?.moved).toBe(true);
  });
});

describe("applyLayoutToColumns", () => {
  it("位置と高さだけを最新のカラムへ反映し、orderを振り直す", () => {
    const opened = [
      column("a", 1, 1, { order: 0 }),
      column("b", 2, 1, { order: 1 }),
    ];
    const state = setCardHeight(
      appendToLane(createLayoutState(opened), "a", 1),
      "a",
      { heightMode: "fixed", heightValue: 30, heightUnit: "%" },
    );
    const latest = opened.map((c) => ({ ...c, label: "改名", width: 500 }));

    const applied = applyLayoutToColumns(state, latest);

    expect(applied).toEqual([
      {
        ...latest[0],
        gridCol: 2,
        gridRow: 2,
        order: 1,
        heightMode: "fixed",
        heightValue: 30,
        heightUnit: "%",
      },
      { ...latest[1], order: 0 },
    ]);
  });

  it("下書きに無いカラムは変更しない", () => {
    const state = createLayoutState([column("a", 1, 1)]);
    const added = column("new", 2, 1, { order: 1 });
    expect(applyLayoutToColumns(state, [column("a", 1, 1), added])[1]).toEqual(
      added,
    );
  });
});

describe("parseHeightInput", () => {
  it.each([
    ["500", "px" as const, 500],
    ["1", "px" as const, 1],
    ["101", "px" as const, 101],
    ["100", "%" as const, 100],
  ])("正しい入力 %s (%s) は数値にする", (text, unit, expected) => {
    expect(parseHeightInput(text, unit)).toBe(expected);
  });

  it.each([
    ["", "px" as const],
    ["0", "px" as const],
    ["-5", "px" as const],
    ["1.5", "px" as const],
    ["abc", "px" as const],
    ["1e3", "px" as const],
    ["101", "%" as const],
  ])("不正な入力「%s」(%s) は採用しない", (text, unit) => {
    expect(parseHeightInput(text, unit)).toBeNull();
  });
});

describe("moveFilledLane", () => {
  it("カードのある列だけを入れ替え、空の列の位置は保つ", () => {
    const state = createLayoutState([
      column("a", 1, 1),
      column("b", 3, 1),
      column("c", 4, 1),
    ]);
    const moved = moveFilledLane(state, 2, 0);
    expect(cardIds(moved)).toEqual([["c"], [], ["a"], ["b"]]);
  });

  it.each([
    [0, 0],
    [-1, 0],
    [2, 0],
    [0, -1],
    [0, 2],
  ])("同じ位置や範囲外(%i→%i)の移動は同じ状態を返す", (from, to) => {
    const state = createLayoutState([column("a", 1, 1), column("b", 3, 1)]);
    expect(moveFilledLane(state, from, to)).toBe(state);
  });
});
