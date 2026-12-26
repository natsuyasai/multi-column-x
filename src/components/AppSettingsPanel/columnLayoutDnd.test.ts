import { describe, expect, it } from "vitest";
import {
  applyDrop,
  nextKeyboardTarget,
} from "@/components/AppSettingsPanel/columnLayoutDnd";
import {
  addLane,
  createLayoutState,
} from "@/components/AppSettingsPanel/columnLayoutState";
import type { Column } from "@/types";
import { DEFAULT_COLUMN_SETTINGS } from "@/types";

function column(id: string, gridCol: number, gridRow: number): Column {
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
  };
}

// 列1「home」、列2に上から「main」「notice」、列3に「it」、未割当「search」「extra」
const initial = createLayoutState([
  column("home", 1, 1),
  column("main", 2, 1),
  column("notice", 2, 2),
  column("it", 3, 1),
  column("search", 0, 0),
  column("extra", 0, 0),
]);

describe("applyDrop", () => {
  it("置ける場所が無いところで離すと何も変えない", () => {
    expect(applyDrop(initial, "card:home", null)).toBe(initial);
  });
});

const cardIds = (state: typeof initial) => state.lanes.map((l) => l.cardIds);
const drop = (activeId: string, overId: string) =>
  applyDrop(initial, activeId, overId);

describe("applyDrop 列のドラッグ", () => {
  it("列の見出しを別の列へドロップすると中のカラムごと移動し間の列がずれる", () => {
    const next = drop("lanehead:lane-2", "lane:lane-0");

    expect(cardIds(next)).toEqual([["it"], ["home"], ["main", "notice"]]);
  });
});

describe("applyDrop 列を別の列のカードへ重ねる", () => {
  it("そのカードのある列の位置へ移動する", () => {
    const next = drop("lanehead:lane-2", "card:home");

    expect(cardIds(next)).toEqual([["it"], ["home"], ["main", "notice"]]);
  });
});

describe("applyDrop 列を未割当へ重ねる", () => {
  it.each(["unassigned", "card:search"])("%s では何も変えない", (overId) => {
    expect(drop("lanehead:lane-2", overId)).toBe(initial);
  });
});

describe("applyDrop カードのドラッグ", () => {
  it("別の列の空きへドロップするとその列の一番下へ移動する", () => {
    const next = drop("card:home", "lane:lane-2");

    expect(cardIds(next)).toEqual([[], ["main", "notice"], ["it", "home"]]);
  });
});

describe("applyDrop カードを自分の列の空きへ落とす", () => {
  it("今いる列なら順番を変えない", () => {
    expect(drop("card:main", "lane:lane-1")).toBe(initial);
  });
});

describe("applyDrop カードを別のカードへ落とす", () => {
  it("2つのカラムの位置を入れ替える", () => {
    const next = drop("card:notice", "card:it");

    expect(cardIds(next)).toEqual([["home"], ["main", "it"], ["notice"]]);
  });
});

describe("applyDrop カードを自分や未割当と重ねる", () => {
  it("自分の上に落としても何も変えない", () => {
    expect(drop("card:it", "card:it")).toBe(initial);
  });

  it("未割当のカードを割当済みのカードへ落とすと重ねられた側が未割当になる", () => {
    const next = drop("card:search", "card:it");

    expect(cardIds(next)).toEqual([["home"], ["main", "notice"], ["search"]]);
    expect(next.unassigned).toEqual(["it", "extra"]);
  });
});

describe("applyDrop カードを未割当の帯へ落とす", () => {
  it("割当済みのカードは未割当になる", () => {
    const next = drop("card:it", "unassigned");

    expect(cardIds(next)).toEqual([["home"], ["main", "notice"], []]);
    expect(next.unassigned).toEqual(["search", "extra", "it"]);
  });
});

describe("applyDrop カードを未割当のカードへ落とす", () => {
  it("割当済みのカードは未割当になり、相手のカードは割り当てない", () => {
    const next = drop("card:it", "card:search");

    expect(cardIds(next)).toEqual([["home"], ["main", "notice"], []]);
    expect(next.unassigned).toEqual(["search", "extra", "it"]);
  });
});

describe("applyDrop 未割当のカードを未割当の側へ落とす", () => {
  it.each(["unassigned", "card:extra"])("%s では何も変えない", (overId) => {
    expect(drop("card:search", overId)).toBe(initial);
  });
});

describe("nextKeyboardTarget 列のドラッグ", () => {
  it("→ で右隣の列になる", () => {
    expect(
      nextKeyboardTarget(
        initial,
        "lanehead:lane-0",
        "lane:lane-0",
        "ArrowRight",
      ),
    ).toBe("lane:lane-1");
  });
});

describe("nextKeyboardTarget 列を左へ", () => {
  it("← で左隣の列になる", () => {
    expect(
      nextKeyboardTarget(
        initial,
        "lanehead:lane-2",
        "lane:lane-2",
        "ArrowLeft",
      ),
    ).toBe("lane:lane-1");
  });
});

describe("nextKeyboardTarget 列の端", () => {
  it.each([
    ["ArrowLeft", "lane:lane-0"],
    ["ArrowRight", "lane:lane-2"],
  ])("%s は端の列で止まる", (code, current) => {
    expect(nextKeyboardTarget(initial, "lanehead:lane-0", current, code)).toBe(
      current,
    );
  });
});

describe("nextKeyboardTarget 列のドラッグの上下", () => {
  it.each(["ArrowUp", "ArrowDown"])("%s では移動先を変えない", (code) => {
    expect(
      nextKeyboardTarget(initial, "lanehead:lane-1", "lane:lane-1", code),
    ).toBe("lane:lane-1");
  });
});

describe("nextKeyboardTarget カードの左右", () => {
  it.each([
    ["ArrowLeft", "lane:lane-0"],
    ["ArrowRight", "lane:lane-2"],
  ])("%s でカードのある列の隣の列になる", (code, expected) => {
    expect(nextKeyboardTarget(initial, "card:main", "card:main", code)).toBe(
      expected,
    );
  });

  it.each(["unassigned", "card:search"])(
    "%s から ← を押すと末尾の列になる",
    (current) => {
      expect(
        nextKeyboardTarget(initial, "card:search", current, "ArrowLeft"),
      ).toBe("lane:lane-2");
    },
  );
});

describe("nextKeyboardTarget 未割当から右へ", () => {
  it("→ で先頭の列になる", () => {
    expect(
      nextKeyboardTarget(initial, "card:search", "unassigned", "ArrowRight"),
    ).toBe("lane:lane-0");
  });
});

describe("nextKeyboardTarget カードの上下", () => {
  it("↓ で列内の次のカードになる", () => {
    expect(
      nextKeyboardTarget(initial, "card:main", "card:main", "ArrowDown"),
    ).toBe("card:notice");
  });
});

describe("nextKeyboardTarget 列の一番下", () => {
  it("最後のカードから ↓ で列の空きになる", () => {
    expect(
      nextKeyboardTarget(initial, "card:main", "card:notice", "ArrowDown"),
    ).toBe("lane:lane-1");
  });
});

describe("nextKeyboardTarget 列の空きから下", () => {
  it("↓ では動かない", () => {
    expect(
      nextKeyboardTarget(initial, "card:main", "lane:lane-1", "ArrowDown"),
    ).toBe("lane:lane-1");
  });
});

describe("nextKeyboardTarget 上へ", () => {
  it("列の空きから ↑ で最後のカードになる", () => {
    expect(
      nextKeyboardTarget(initial, "card:main", "lane:lane-1", "ArrowUp"),
    ).toBe("card:notice");
  });
});

describe("nextKeyboardTarget 列の一番上から上へ", () => {
  it("先頭のカードから ↑ で未割当になる", () => {
    expect(
      nextKeyboardTarget(initial, "card:main", "card:main", "ArrowUp"),
    ).toBe("unassigned");
  });
});

describe("nextKeyboardTarget 未割当から下へ", () => {
  it.each(["unassigned", "card:search"])("%s から ↓ で列1になる", (current) => {
    expect(
      nextKeyboardTarget(initial, "card:search", current, "ArrowDown"),
    ).toBe("lane:lane-0");
  });
});

describe("nextKeyboardTarget その他", () => {
  it("未割当から ↑ を押しても変えない", () => {
    expect(
      nextKeyboardTarget(initial, "card:search", "unassigned", "ArrowUp"),
    ).toBe("unassigned");
  });

  it("空の列の空きから ↑ で未割当になる", () => {
    const state = addLane(initial);

    expect(
      nextKeyboardTarget(state, "card:home", "lane:lane-3", "ArrowUp"),
    ).toBe("unassigned");
  });

  it("矢印以外のキーでは変えない", () => {
    expect(nextKeyboardTarget(initial, "card:it", "card:it", "KeyA")).toBe(
      "card:it",
    );
  });
});
