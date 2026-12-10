// ホバーの拡大表示を出す・閉じる判断（純粋な状態機械）を検証する。
import { describe, it, expect } from "vitest";
import {
  MCX_PREVIEW_DWELL_MS,
  MCX_PREVIEW_INITIAL_HOVER_STATE,
  MCX_PREVIEW_MOVE_THRESHOLD_PX,
  mcxPreviewReduce,
  type McxPreviewHoverAction,
  type McxPreviewHoverInput,
} from "./media_preview_hover_logic";

type Move = Extract<McxPreviewHoverInput, { type: "move" }>;

function move(
  x: number,
  key: string | null,
  overrides: Partial<Move> = {},
): Move {
  return {
    type: "move",
    x,
    y: 0,
    key,
    pointerType: "mouse",
    buttons: 0,
    menuOpen: false,
    ...overrides,
  };
}

function hover() {
  let state = MCX_PREVIEW_INITIAL_HOVER_STATE;
  return {
    get state() {
      return state;
    },
    send(...inputs: McxPreviewHoverInput[]): McxPreviewHoverAction[] {
      return inputs.flatMap((input) => {
        const result = mcxPreviewReduce(state, input);
        state = result.state;
        return result.actions;
      });
    },
  };
}

const START = { type: "startTimer" } as const;
const TIMER = { type: "timer" } as const;
const INVALIDATE = { type: "invalidate" } as const;
const SCROLL = { type: "scroll" } as const;
const LEAVE = { type: "leave" } as const;

function shows(actions: McxPreviewHoverAction[]): string[] {
  return actions.flatMap((action) =>
    action.type === "show" ? [action.key] : [],
  );
}

function count(actions: McxPreviewHoverAction[], type: string): number {
  return actions.filter((action) => action.type === type).length;
}

/** カーソルを外から対象の上へ動かして、待ち時間を数え始めた状態にする。 */
function enter(machine: ReturnType<typeof hover>, key = "a") {
  return machine.send(move(0, null), move(100, key));
}

/** 対象の拡大表示を出した状態にする。 */
function shown(key = "a") {
  const machine = hover();
  enter(machine, key);
  machine.send(TIMER);
  return machine;
}

describe("ホバーの判断", () => {
  it("待ち時間は0.5秒で、動いたとみなす距離は5pxを超えた場合である", () => {
    expect(MCX_PREVIEW_DWELL_MS).toBe(500);
    expect(MCX_PREVIEW_MOVE_THRESHOLD_PX).toBe(5);
  });

  it("カーソルを止めて0.5秒たつと拡大表示が出る", () => {
    const machine = hover();

    expect(enter(machine)).toContainEqual(START);
    expect(shows(machine.send(TIMER))).toEqual(["a"]);
  });

  it("0.5秒たつ前にカーソルが離れると拡大表示は出ない", () => {
    const machine = hover();
    enter(machine);

    const actions = machine.send(move(200, null), TIMER);

    expect(actions).toContainEqual({ type: "cancelTimer" });
    expect(shows(actions)).toEqual([]);
  });

  it("カーソルが動いている間は拡大表示が出ない（動くたびに数え直す）", () => {
    const machine = hover();
    enter(machine);

    for (const x of [106, 112, 118]) {
      expect(machine.send(move(x, "a"))).toEqual([START]);
    }
  });

  it("5px以内の揺れでは数え直さない", () => {
    const machine = hover();
    enter(machine);

    const actions = machine.send(
      move(104, "a"),
      move(96, "a"),
      move(105, "a"),
      move(100, "a", { y: 5 }),
    );

    expect(actions).toEqual([]);
    expect(shows(machine.send(TIMER))).toEqual(["a"]);
  });

  it("数え直しの距離は基準の位置から斜めに測る", () => {
    const machine = hover();
    enter(machine);

    expect(machine.send(move(104, "a", { y: 4 }))).toEqual([START]);
  });

  describe("カーソルを動かさず下にメディアが来ただけでは出ない", () => {
    function expectShownOnlyAfterMove(
      machine: ReturnType<typeof hover>,
      firstActions: McxPreviewHoverAction[],
      at: number,
    ) {
      expect(count(firstActions, "startTimer")).toBe(0);
      expect(shows(machine.send(TIMER))).toEqual([]);
      machine.send(move(at + 10, "v"));
      expect(shows(machine.send(TIMER))).toEqual(["v"]);
    }

    it("画面の大きさの変更や対象の消失（無効化）", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), INVALIDATE);

      const actions = machine.send(move(100, "v"));

      expectShownOnlyAfterMove(machine, actions, 100);
    });

    it("新着の挿入", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null));

      const actions = machine.send(move(100, "v"));

      expectShownOnlyAfterMove(machine, actions, 100);
    });

    it("カラムの再読み込み", () => {
      const machine = hover();

      const actions = machine.send(move(100, "v"));

      expectShownOnlyAfterMove(machine, actions, 100);
    });

    it.each(["アプリがアクティブになること", "ダイアログが閉じること"])(
      "%s",
      () => {
        const machine = hover();
        machine.send(move(0, null), move(100, "v"), LEAVE);

        const actions = machine.send(move(300, "v"));

        expectShownOnlyAfterMove(machine, actions, 300);
      },
    );

    it("無効化の後に5px以内だけ動いても出ない", () => {
      const machine = hover();
      enter(machine);
      machine.send(INVALIDATE);

      expect(count(machine.send(move(102, "v")), "startTimer")).toBe(0);
    });
  });

  describe("スクロールの後は、カーソルを動かさなくても下にメディアが来たら出る", () => {
    it("スクロールで閉じ、同じ位置で対象が来ると0.5秒後に出る", () => {
      const machine = shown("a");

      const closed = machine.send(SCROLL);
      expect(closed).toContainEqual({ type: "close" });
      expect(closed).toContainEqual({ type: "cancelTimer" });

      expect(machine.send(move(100, "v"))).toContainEqual(START);
      expect(shows(machine.send(TIMER))).toEqual(["v"]);
    });

    it("スクロールの前に対象の無い所で止まっていても出る", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), SCROLL);

      expect(machine.send(move(100, "v"))).toContainEqual(START);
      expect(shows(machine.send(TIMER))).toEqual(["v"]);
    });

    it("スクロールの後に5px以内だけ揺れても出る", () => {
      const machine = hover();
      enter(machine);
      machine.send(SCROLL);

      expect(count(machine.send(move(102, "v")), "startTimer")).toBe(1);
    });

    it("スクロールが続く間は、そのたびに待ちを取り消す", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), SCROLL);
      machine.send(move(100, "v"));

      const actions = machine.send(SCROLL, SCROLL);

      expect(count(actions, "cancelTimer")).toBe(2);
      expect(shows(machine.send(TIMER))).toEqual([]);
    });

    it("スクロールの後の対象が無ければ何も始めない", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), SCROLL);

      expect(machine.send(move(100, null))).toEqual([]);
    });

    it("スクロールの後の最初の移動だけが対象で、次の同位置の移動では始めない", () => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), SCROLL, move(100, null));

      // 最初の移動で消費済み。新着の挿入などは従来どおり出さない
      expect(count(machine.send(move(100, "v")), "startTimer")).toBe(0);
    });

    it("ボタンを押している間やブロックされた対象には始めない", () => {
      const pressed = hover();
      pressed.send(move(0, null), move(100, null), SCROLL);
      expect(
        count(pressed.send(move(100, "v", { buttons: 1 })), "startTimer"),
      ).toBe(0);

      const blocked = hover();
      blocked.send(
        move(0, null),
        move(100, "v"),
        { type: "press", key: "v" },
        SCROLL,
      );
      expect(count(blocked.send(move(100, "v")), "startTimer")).toBe(0);
    });

    it.each([
      ["本体の側で閉じた", { type: "ended" } as const],
      ["別の対象を押した", { type: "press", key: "x" } as const],
      ["無効化された", INVALIDATE],
    ])("スクロールの後に%sあとの同位置の移動では始めない", (_name, input) => {
      const machine = hover();
      machine.send(move(0, null), move(100, null), SCROLL, input);

      expect(count(machine.send(move(100, "v")), "startTimer")).toBe(0);
    });

    it("ポインタ位置が未確定の最初の移動では始めない", () => {
      const machine = hover();
      machine.send(SCROLL);

      expect(machine.send(move(100, "v"))).toEqual([]);
    });
  });

  describe("ボタンを押している間やメニューを開いている間は出ない", () => {
    it.each([
      ["マウスのボタンを押している", { buttons: 1 }],
      ["右クリックのメニューが開いている", { menuOpen: true }],
    ])("%s", (_name, overrides) => {
      const machine = hover();

      const actions = machine.send(
        move(0, null, overrides),
        move(100, "a", overrides),
        move(120, "a", overrides),
        TIMER,
      );

      expect(count(actions, "startTimer")).toBe(0);
      expect(shows(actions)).toEqual([]);
    });

    it("待っている間にボタンを押して動かすと待ちを取り消す", () => {
      const machine = hover();
      enter(machine);

      expect(
        shows(machine.send(move(101, "a", { buttons: 1 }), TIMER)),
      ).toEqual([]);
    });
  });

  describe("タッチ操作では拡大表示が出ない", () => {
    it.each(["touch", "pen"])("%s", (pointerType) => {
      const machine = hover();

      const actions = machine.send(
        move(0, null, { pointerType }),
        move(100, "a", { pointerType }),
        move(120, "a", { pointerType }),
        TIMER,
      );

      expect(count(actions, "startTimer")).toBe(0);
      expect(shows(actions)).toEqual([]);
    });
  });

  describe("閉じ方", () => {
    it("カーソルがメディアから離れると拡大表示が閉じる", () => {
      const machine = shown();

      expect(count(machine.send(move(300, null)), "close")).toBe(1);
    });

    it("隣の画像へ移ると閉じて改めて待ってから出る", () => {
      const machine = shown();

      const actions = machine.send(move(200, "b"));

      expect(actions).toEqual([
        { type: "cancelTimer" },
        { type: "close" },
        START,
      ]);
      expect(shows(machine.send(TIMER))).toEqual(["b"]);
    });

    it("表示中に同じ対象の上で動いても閉じも出し直しもしない", () => {
      const machine = shown();

      expect(machine.send(move(130, "a"))).toEqual([]);
    });

    it("本体の側で閉じた後は次に動くまで出し直さない", () => {
      const machine = shown();

      expect(machine.send({ type: "ended" }, move(102, "a"), TIMER)).toEqual([
        { type: "cancelTimer" },
      ]);
      machine.send(move(130, "a"));
      expect(shows(machine.send(TIMER))).toEqual(["a"]);
    });

    it("クリックで閉じた後はカーソルが一度離れるまで出さない", () => {
      const machine = shown();

      expect(count(machine.send({ type: "press", key: "a" }), "close")).toBe(1);
      expect(count(machine.send(move(130, "a")), "startTimer")).toBe(0);
      machine.send(move(300, null));
      expect(machine.send(move(100, "a"))).toContainEqual(START);
    });

    it("押した対象とは別の対象へ移れば出る", () => {
      const machine = shown();
      machine.send({ type: "press", key: "a" });

      expect(machine.send(move(300, "b"))).toContainEqual(START);
    });

    it("カーソルがページの外へ出ると閉じる", () => {
      const machine = shown();

      expect(count(machine.send(LEAVE), "close")).toBe(1);
    });
  });
});
