// 長押しで拡大表示やメニューを出すかを決める状態機械。DOM には触れない。
// このファイルを import してよいのは media_preview エントリとその配下だけ。

export const MCX_PREVIEW_TOUCH_MOVE_PX = 10;
/** 直前のスクロールからこの時間内に指を置いた場合は、勢いのついたスクロールを止める操作とみなす（ms）。 */
export const MCX_PREVIEW_TOUCH_SCROLL_QUIET_MS = 150;

export interface McxPreviewTouchState {
  /** idle: 指が無い / pressing: 長押しの候補 / spent: 対象に触れているが出さない（条件外か、出した後） / other: 対象でない場所に触れている */
  phase: "idle" | "pressing" | "spent" | "other";
  x: number;
  y: number;
  lastScrollAt: number;
}

export type McxPreviewTouchInput =
  | {
      type: "start";
      touches: number;
      x: number;
      y: number;
      now: number;
      onTarget: boolean;
    }
  | { type: "move"; touches: number; x: number; y: number }
  | { type: "release"; touches: number }
  | { type: "scroll"; now: number }
  | { type: "longPress" };

export interface McxPreviewTouchResult {
  state: McxPreviewTouchState;
  /** longPress: 拡大表示かメニューを出す */
  open: boolean;
  /** 長押し・ドラッグ・選択の既定動作と、ほかのメニューを抑える */
  suppress: boolean;
}

export const MCX_PREVIEW_INITIAL_TOUCH_STATE: McxPreviewTouchState = {
  phase: "idle",
  x: 0,
  y: 0,
  lastScrollAt: Number.NEGATIVE_INFINITY,
};

function mcxPreviewTouchResult(
  state: McxPreviewTouchState,
  open = false,
): McxPreviewTouchResult {
  const suppress = state.phase === "pressing" || state.phase === "spent";
  return { state, open, suppress };
}

/** 長押しの候補だけを「出さない」にする。 */
function mcxPreviewTouchSpend(
  state: McxPreviewTouchState,
): McxPreviewTouchState {
  return state.phase === "pressing" ? { ...state, phase: "spent" } : state;
}

function mcxPreviewTouchStartPhase(
  state: McxPreviewTouchState,
  input: Extract<McxPreviewTouchInput, { type: "start" }>,
): McxPreviewTouchState["phase"] {
  if (input.touches >= 2) {
    const touchingTarget =
      state.phase === "pressing" || state.phase === "spent" || input.onTarget;
    return touchingTarget ? "spent" : "other";
  }
  if (!input.onTarget) return "other";
  return input.now - state.lastScrollAt < MCX_PREVIEW_TOUCH_SCROLL_QUIET_MS
    ? "spent"
    : "pressing";
}

export function mcxPreviewTouchReduce(
  state: McxPreviewTouchState,
  input: McxPreviewTouchInput,
): McxPreviewTouchResult {
  switch (input.type) {
    case "start":
      return mcxPreviewTouchResult({
        ...state,
        phase: mcxPreviewTouchStartPhase(state, input),
        x: input.x,
        y: input.y,
      });
    case "move": {
      const cancels =
        input.touches >= 2 ||
        Math.hypot(input.x - state.x, input.y - state.y) >
          MCX_PREVIEW_TOUCH_MOVE_PX;
      return mcxPreviewTouchResult(
        cancels ? mcxPreviewTouchSpend(state) : state,
      );
    }
    case "release":
      return mcxPreviewTouchResult(
        input.touches === 0
          ? { ...state, phase: "idle" }
          : mcxPreviewTouchSpend(state),
      );
    case "scroll":
      return mcxPreviewTouchResult({
        ...mcxPreviewTouchSpend(state),
        lastScrollAt: input.now,
      });
    case "longPress":
      return state.phase === "pressing"
        ? mcxPreviewTouchResult(mcxPreviewTouchSpend(state), true)
        : mcxPreviewTouchResult(state);
  }
}
