// 長押しで拡大表示やメニューを出すかを決める状態機械を検証する。
import { describe, it, expect } from "vitest";
import {
  MCX_PREVIEW_INITIAL_TOUCH_STATE,
  mcxPreviewTouchReduce,
  type McxPreviewTouchInput,
  type McxPreviewTouchResult,
} from "./media_preview_touch_logic";

/** 入力を順に与えた最後の結果。 */
function run(...inputs: McxPreviewTouchInput[]): McxPreviewTouchResult {
  let result: McxPreviewTouchResult = {
    state: MCX_PREVIEW_INITIAL_TOUCH_STATE,
    open: false,
    suppress: false,
  };
  for (const input of inputs) {
    result = mcxPreviewTouchReduce(result.state, input);
  }
  return result;
}

function start(
  overrides: Partial<Extract<McxPreviewTouchInput, { type: "start" }>> = {},
): McxPreviewTouchInput {
  return {
    type: "start",
    touches: 1,
    x: 100,
    y: 200,
    now: 10_000,
    onTarget: true,
    ...overrides,
  };
}

describe("指を置いた場合", () => {
  it("対象に1本の指を置くと長押しの候補になり位置を覚える", () => {
    const result = run(start({ x: 12, y: 34 }));

    expect(result.state).toMatchObject({ phase: "pressing", x: 12, y: 34 });
    expect(result.suppress).toBe(true);
    expect(result.open).toBe(false);
  });

  it("対象でない場所に指を置くと何も抑えない", () => {
    const result = run(start({ onTarget: false }));

    expect(result.state.phase).toBe("other");
    expect(result.suppress).toBe(false);
  });
});

describe("長押し中に指が10pxを超えて動くと何も出ない", () => {
  const press = start({ x: 100, y: 200 });

  it("10pxを超えて動いた後の長押しは出ない", () => {
    const result = run(
      press,
      { type: "move", touches: 1, x: 110.1, y: 200 },
      { type: "longPress" },
    );

    expect(result.open).toBe(false);
    expect(result.state.phase).toBe("spent");
    expect(result.suppress).toBe(true);
  });

  it("斜めの移動は直線の距離で数える", () => {
    const result = run(
      press,
      { type: "move", touches: 1, x: 108, y: 208 },
      { type: "longPress" },
    );

    expect(result.open).toBe(false);
  });

  it("ちょうど10pxの移動では候補のままで出る", () => {
    const result = run(
      press,
      { type: "move", touches: 1, x: 106, y: 208 },
      { type: "longPress" },
    );

    expect(result.open).toBe(true);
  });

  it("一度超えた後に戻っても出ない", () => {
    const result = run(
      press,
      { type: "move", touches: 1, x: 130, y: 200 },
      { type: "move", touches: 1, x: 100, y: 200 },
      { type: "longPress" },
    );

    expect(result.open).toBe(false);
  });

  it("対象でない場所に触れている指の移動では状態が変わらない", () => {
    const result = run(start({ onTarget: false }), {
      type: "move",
      touches: 1,
      x: 500,
      y: 500,
    });

    expect(result.state.phase).toBe("other");
    expect(result.suppress).toBe(false);
  });
});

describe("長押し", () => {
  it("候補の長押しは出し、同じ接触の2回目は出さないが抑え続ける", () => {
    const first = run(start(), { type: "longPress" });
    const second = mcxPreviewTouchReduce(first.state, { type: "longPress" });

    expect(first).toMatchObject({ open: true, suppress: true });
    expect(first.state.phase).toBe("spent");
    expect(second).toMatchObject({ open: false, suppress: true });
  });

  it.each([
    ["指が無い", [], "idle"],
    ["対象でない場所に触れている", [start({ onTarget: false })], "other"],
  ] as const)("%s場合は出さず抑えない", (_name, inputs, phase) => {
    const result = run(...inputs, { type: "longPress" });

    expect(result).toMatchObject({ open: false, suppress: false });
    expect(result.state.phase).toBe(phase);
  });
});

describe("長押しではない触れ方では何も出ない", () => {
  describe("勢いのついたスクロールを止める操作", () => {
    it("直前のスクロールから150ms未満で指を置いた長押しは出ない", () => {
      const result = run(
        { type: "scroll", now: 9_851 },
        start({ now: 10_000 }),
        { type: "longPress" },
      );

      expect(result).toMatchObject({ open: false, suppress: true });
    });

    it("直前のスクロールから150ms以上たっていれば出る", () => {
      const result = run(
        { type: "scroll", now: 9_850 },
        start({ now: 10_000 }),
        { type: "longPress" },
      );

      expect(result.open).toBe(true);
    });

    it("指を置いている間にスクロールした場合は出ない", () => {
      const result = run(
        start(),
        { type: "scroll", now: 10_100 },
        { type: "longPress" },
      );

      expect(result.open).toBe(false);
    });

    it("スクロールは指の有無を変えない", () => {
      expect(run({ type: "scroll", now: 1 }).state.phase).toBe("idle");
    });
  });

  describe("2本の指", () => {
    it("対象に2本の指を置いた長押しは出ない", () => {
      const result = run(start({ touches: 2 }), { type: "longPress" });

      expect(result).toMatchObject({ open: false, suppress: true });
    });

    it("候補の指に2本目を足すと出ない（2本目が対象の外でも）", () => {
      const result = run(start(), start({ touches: 2, onTarget: false }), {
        type: "longPress",
      });

      expect(result).toMatchObject({ open: false, suppress: true });
    });

    it("対象の外の指に2本目を対象へ足しても出ない", () => {
      const result = run(start({ onTarget: false }), start({ touches: 2 }), {
        type: "longPress",
      });

      expect(result.open).toBe(false);
    });

    it("2本とも対象の外なら何も抑えない", () => {
      const result = run(
        start({ onTarget: false }),
        start({ touches: 2, onTarget: false }),
      );

      expect(result).toMatchObject({ suppress: false });
      expect(result.state.phase).toBe("other");
    });

    it("移動の通知で2本になっていれば出ない", () => {
      const result = run(
        start({ x: 1, y: 1 }),
        { type: "move", touches: 2, x: 1, y: 1 },
        { type: "longPress" },
      );

      expect(result.open).toBe(false);
    });
  });
});

describe("指を離した場合", () => {
  it("すべての指が離れると何も抑えず、直前のスクロールの時刻は保つ", () => {
    const result = run({ type: "scroll", now: 42 }, start(), {
      type: "release",
      touches: 0,
    });

    expect(result).toMatchObject({ open: false, suppress: false });
    expect(result.state).toMatchObject({ phase: "idle", lastScrollAt: 42 });
  });

  it("指が残っていれば候補は出ないままになる", () => {
    const result = run(
      start(),
      { type: "release", touches: 1 },
      {
        type: "longPress",
      },
    );

    expect(result).toMatchObject({ open: false, suppress: true });
  });

  it("指が残っていて対象の外に触れていた場合は変えない", () => {
    const result = run(start({ onTarget: false }), {
      type: "release",
      touches: 1,
    });

    expect(result.state.phase).toBe("other");
  });
});
