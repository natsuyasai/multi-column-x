// PC のホバーで拡大表示を出す・閉じる判断（純粋な状態機械）。
// このファイルを import してよいのは media_preview エントリとその配下だけ。

/** カーソルが止まってから拡大表示を出すまでの時間（ms）。 */
export const MCX_PREVIEW_DWELL_MS = 500;
/** この距離を超えて画面上の位置が変わったら、カーソルが動いたと扱う（px）。 */
export const MCX_PREVIEW_MOVE_THRESHOLD_PX = 5;

interface McxPreviewPoint {
  x: number;
  y: number;
}

export interface McxPreviewHoverState {
  /** 待ち時間を数え直す基準（画面座標） */
  anchor: McxPreviewPoint | null;
  /** 直前の move の画面座標 */
  last: McxPreviewPoint | null;
  /** 直近の出来事がカーソルの移動か */
  fresh: boolean;
  /** カーソルの下の対象 */
  key: string | null;
  pendingKey: string | null;
  activeKey: string | null;
  /** 押された対象。カーソルが一度離れるまで出さない */
  blockedKey: string | null;
  /** スクロールの後、まだ move を処理していない。最初の move では同位置でも待ちを始める */
  scrolled: boolean;
}

export type McxPreviewHoverInput =
  | {
      type: "move";
      x: number;
      y: number;
      key: string | null;
      pointerType: string;
      buttons: number;
      menuOpen: boolean;
    }
  | { type: "press"; key: string | null }
  | { type: "leave" }
  /** スクロール。閉じて待ちを取り消し、次の move では同位置でも待ちを始める */
  | { type: "scroll" }
  /** 画面の大きさ変更、対象の消失・移動 */
  | { type: "invalidate" }
  | { type: "timer" }
  /** 本体の側で閉じた、または受け付けられなかった */
  | { type: "ended" };

export type McxPreviewHoverAction =
  | { type: "startTimer" }
  | { type: "cancelTimer" }
  | { type: "show"; key: string }
  | { type: "close" };

export interface McxPreviewHoverResult {
  state: McxPreviewHoverState;
  actions: McxPreviewHoverAction[];
}

export const MCX_PREVIEW_INITIAL_HOVER_STATE: McxPreviewHoverState = {
  anchor: null,
  last: null,
  fresh: false,
  key: null,
  pendingKey: null,
  activeKey: null,
  blockedKey: null,
  scrolled: false,
};

function mcxPreviewCancel(
  state: McxPreviewHoverState,
  actions: McxPreviewHoverAction[],
): void {
  state.pendingKey = null;
  actions.push({ type: "cancelTimer" });
}

function mcxPreviewClose(
  state: McxPreviewHoverState,
  actions: McxPreviewHoverAction[],
): void {
  if (state.activeKey === null) return;
  state.activeKey = null;
  actions.push({ type: "close" });
}

function mcxPreviewCancelAndClose(
  state: McxPreviewHoverState,
  actions: McxPreviewHoverAction[],
): void {
  mcxPreviewCancel(state, actions);
  mcxPreviewClose(state, actions);
}

function mcxPreviewStartTimer(
  state: McxPreviewHoverState,
  actions: McxPreviewHoverAction[],
): void {
  state.pendingKey = state.key;
  actions.push({ type: "startTimer" });
}

function mcxPreviewMove(
  state: McxPreviewHoverState,
  input: Extract<McxPreviewHoverInput, { type: "move" }>,
  actions: McxPreviewHoverAction[],
): void {
  const point = { x: input.x, y: input.y };
  const previous = state.last;
  const scrolled = state.scrolled;
  state.last = point;
  state.scrolled = false;

  if (input.pointerType !== "mouse" || input.buttons !== 0 || input.menuOpen) {
    state.anchor = point;
    state.fresh = false;
    mcxPreviewCancelAndClose(state, actions);
    return;
  }
  if (state.anchor === null) {
    state.anchor = point;
    state.key = input.key;
    return;
  }
  const moved =
    Math.hypot(point.x - state.anchor.x, point.y - state.anchor.y) >
    MCX_PREVIEW_MOVE_THRESHOLD_PX;
  if (moved) {
    state.anchor = point;
    state.fresh = true;
  }
  if (state.blockedKey !== null && input.key !== state.blockedKey) {
    state.blockedKey = null;
  }
  const canStart = input.key !== null && input.key !== state.blockedKey;

  if (input.key !== state.key) {
    mcxPreviewCancelAndClose(state, actions);
    state.key = input.key;
    if (scrolled && canStart) {
      // スクロールの後、カーソルは動かずに下へメディアが来た
      mcxPreviewStartTimer(state, actions);
    } else if (previous && previous.x === point.x && previous.y === point.y) {
      // カーソルは動かず下のメディアが変わった（新着の挿入や再描画の後の合成イベント）
      state.fresh = false;
    } else if (canStart && state.fresh) {
      mcxPreviewStartTimer(state, actions);
    }
    return;
  }
  if (moved && canStart && state.activeKey === null) {
    mcxPreviewStartTimer(state, actions);
  }
}

export function mcxPreviewReduce(
  current: McxPreviewHoverState,
  input: McxPreviewHoverInput,
): McxPreviewHoverResult {
  const state = { ...current };
  const actions: McxPreviewHoverAction[] = [];
  switch (input.type) {
    case "move":
      mcxPreviewMove(state, input, actions);
      break;
    case "timer":
      // 受け付けられなくても、次にカーソルが動くまで再試行しない
      if (state.pendingKey !== null) {
        state.activeKey = state.pendingKey;
        state.pendingKey = null;
        actions.push({ type: "show", key: state.activeKey });
      }
      break;
    case "press":
      mcxPreviewCancelAndClose(state, actions);
      state.blockedKey = input.key;
      state.key = input.key;
      state.fresh = false;
      state.scrolled = false;
      break;
    case "leave":
      mcxPreviewCancelAndClose(state, actions);
      state.anchor = null;
      state.last = null;
      state.key = null;
      state.blockedKey = null;
      state.fresh = false;
      state.scrolled = false;
      break;
    case "scroll":
      mcxPreviewCancelAndClose(state, actions);
      state.key = null;
      state.fresh = false;
      state.scrolled = true;
      break;
    case "invalidate":
      mcxPreviewCancelAndClose(state, actions);
      state.key = null;
      state.fresh = false;
      state.scrolled = false;
      break;
    case "ended":
      mcxPreviewCancel(state, actions);
      state.activeKey = null;
      state.fresh = false;
      state.scrolled = false;
      break;
  }
  return { state, actions };
}
