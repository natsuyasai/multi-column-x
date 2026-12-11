// Android の長押しによる拡大表示の配線（指の観測、ネイティブへの要求、表示中の後始末）。
// このファイルを import してよいのは media_preview エントリだけ。
// 重ね表示と長押しメニューはネイティブが描く。出すきっかけはシステムの長押し（contextmenu）。

import {
  mcxPreviewImageUrl,
  mcxPreviewVideoData,
} from "./media_preview_source";
import {
  mcxPreviewFindTarget,
  type McxPreviewTarget,
} from "./media_preview_target";
import {
  MCX_PREVIEW_INITIAL_TOUCH_STATE,
  mcxPreviewTouchReduce,
  type McxPreviewTouchInput,
  type McxPreviewTouchResult,
} from "./media_preview_touch_logic";
import { mcxPreviewHoldVideos } from "./media_preview_video_hold";

/** 要求を出してからネイティブの表示の通知（onShown）を待つ時間（ms）。 */
const MCX_PREVIEW_TOUCH_PENDING_MS = 2000;
/** 応答待ちとして覚えておく要求の数。 */
const MCX_PREVIEW_TOUCH_MAX_PENDING = 4;

interface McxPreviewTouchRequest {
  requestId: number;
  target: McxPreviewTarget;
  /** 拡大表示の再生中に一時停止した動画を再開する */
  resume: (() => void) | null;
  /** 応答待ちの時間が過ぎた。遅れて届く表示の通知は、過ぎた後も受ける */
  expired: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** ネイティブへ渡す内容。動画と GIF は先に長押しメニューを出す。 */
function mcxPreviewTouchPayload(
  requestId: number,
  target: McxPreviewTarget,
): Record<string, unknown> {
  const video = target.kind === "photo" ? null : mcxPreviewVideoData(target);
  return {
    requestId,
    mode: video ? "menu" : "preview",
    kind: target.kind,
    thumbnailUrl: target.thumbnailUrl,
    sourceUrl: video ? video.url : mcxPreviewImageUrl(target.thumbnailUrl),
    downloadPayload:
      video && video.variants.length > 0
        ? JSON.stringify({
            variants: video.variants,
            suggestedFileName: video.statusId,
          })
        : null,
    popupUrl: video
      ? (window.__mcxVideoMenuInfo?.popupUrl(target.element) ?? null)
      : null,
  };
}

/** ネイティブへ拡大表示を要求する。 */
function mcxPreviewTouchPostRequest(
  requestId: number,
  target: McxPreviewTarget,
): void {
  window.__mcxMediaPreviewBridge?.postMessage(
    JSON.stringify({
      type: "openMediaPreview",
      payload: JSON.stringify(mcxPreviewTouchPayload(requestId, target)),
    }),
  );
}

function mcxPreviewTouchFindTarget(
  node: EventTarget | null,
): McxPreviewTarget | null {
  // 届ける手段が無い場合は何も横取りしない。登録の順序に依存しないよう毎回確かめる
  if (!window.__mcxMediaPreviewBridge || !(node instanceof Element)) {
    return null;
  }
  // 拡大表示は元の URL を読むため、ぼかし中のメディアも対象にする
  return mcxPreviewFindTarget(node, {
    pathname: window.location.pathname,
    blurEnabled: false,
    allowPlaying: true,
  });
}

/** 応答待ちの期限のタイマーを止める。 */
function mcxPreviewTouchForget(entry: McxPreviewTouchRequest): void {
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = null;
}

/** 応答待ちの要求をすべて期限切れにする。 */
function mcxPreviewTouchExpireAll(pending: McxPreviewTouchRequest[]): void {
  for (const entry of pending) {
    mcxPreviewTouchForget(entry);
    entry.expired = true;
  }
}

export function mcxPreviewStartTouch(): void {
  let touch = MCX_PREVIEW_INITIAL_TOUCH_STATE;
  let pressed: EventTarget | null = null;
  // 要求は捨てられることがあるため、表示の通知が来るまでは「応答待ち」、来たら「表示中」にする
  let pending: McxPreviewTouchRequest[] = [];
  let shown: McxPreviewTouchRequest | null = null;
  let lastRequestId = 0;

  function dispatch(input: McxPreviewTouchInput): McxPreviewTouchResult {
    const result = mcxPreviewTouchReduce(touch, input);
    touch = result.state;
    return result;
  }

  /** 自動更新の持ち越しは、表示中か、期限内の応答待ちがある間だけ続ける。 */
  function updateHold(): void {
    window.__mcxMediaPreviewHold =
      shown !== null || pending.some((entry) => !entry.expired);
  }

  function request(target: McxPreviewTarget): void {
    // ページを読み込み直しても番号が戻らないようにする
    lastRequestId = Math.max(lastRequestId + 1, Date.now());
    const requestId = lastRequestId;
    const entry: McxPreviewTouchRequest = {
      requestId,
      target,
      resume: null,
      expired: false,
      timer: null,
    };
    entry.timer = setTimeout(() => {
      entry.timer = null;
      entry.expired = true;
      updateHold();
    }, MCX_PREVIEW_TOUCH_PENDING_MS);
    pending.push(entry);
    while (pending.length > MCX_PREVIEW_TOUCH_MAX_PENDING) {
      const dropped = pending.shift();
      if (dropped) mcxPreviewTouchForget(dropped);
    }
    updateHold();
    mcxPreviewTouchPostRequest(requestId, target);
  }

  /** 指を置いた要素。X の再描画で外れていた場合は、同じ位置の要素を使う。 */
  function pressedElement(): EventTarget | null {
    if (pressed instanceof Element && pressed.isConnected) return pressed;
    return document.elementFromPoint(touch.x, touch.y);
  }

  function onTouchStart(event: TouchEvent): void {
    const first = event.touches[0];
    if (event.touches.length === 1) {
      pressed = event.target;
      // 表示の通知が来ないまま指が置かれたなら、要求は捨てられている。表示中はページに指が
      // 届かないため、表示中でないときだけ予備として応答待ちを終える
      if (!shown) {
        mcxPreviewTouchExpireAll(pending);
        updateHold();
      }
    }
    dispatch({
      type: "start",
      touches: event.touches.length,
      x: first.clientX,
      y: first.clientY,
      now: Date.now(),
      onTarget: mcxPreviewTouchFindTarget(event.target) !== null,
    });
  }

  function onTouchMove(event: TouchEvent): void {
    const first = event.touches[0];
    dispatch({
      type: "move",
      touches: event.touches.length,
      x: first.clientX,
      y: first.clientY,
    });
  }

  // pointer 系は長押しの成立前に取り消されるため、指を離したかは touch 系で見る
  function onTouchRelease(event: TouchEvent): void {
    dispatch({ type: "release", touches: event.touches.length });
  }

  function onScroll(): void {
    dispatch({ type: "scroll", now: Date.now() });
  }

  function onContextMenu(event: Event): void {
    const result = dispatch({ type: "longPress" });
    if (!result.suppress) return;
    event.preventDefault();
    // 既存の動画の長押しメニューを出さない
    event.stopImmediatePropagation();
    if (!result.open) return;
    const target = mcxPreviewTouchFindTarget(pressedElement());
    if (target) request(target);
  }

  function onDefaultGesture(event: Event): void {
    if (touch.phase === "pressing" || touch.phase === "spent") {
      event.preventDefault();
    }
  }

  const observed: AddEventListenerOptions = { capture: true, passive: true };
  const intercepted: AddEventListenerOptions = { capture: true };
  const listeners: [string, EventListener, AddEventListenerOptions][] = [
    ["touchstart", onTouchStart as EventListener, observed],
    ["touchmove", onTouchMove as EventListener, observed],
    ["touchend", onTouchRelease as EventListener, observed],
    ["touchcancel", onTouchRelease as EventListener, observed],
    ["scroll", onScroll, observed],
    ["contextmenu", onContextMenu, intercepted],
    ["dragstart", onDefaultGesture, intercepted],
    ["selectstart", onDefaultGesture, intercepted],
  ];
  for (const [type, listener, options] of listeners) {
    window.addEventListener(type, listener, options);
  }

  /** 表示中の要求の後始末。自動更新の持ち越しは、期限内の応答待ちが無ければやめる。 */
  function finish(): void {
    shown?.resume?.();
    shown = null;
    updateHold();
  }

  window.__mcxMediaPreviewTouch = {
    // ビルド後の起動スクリプトに長押しの拡大表示が含まれるかを見分ける目印
    id: "mcx-media-preview-touch",
    onShown(requestId) {
      const index = pending.findIndex((entry) => entry.requestId === requestId);
      if (index < 0) return;
      const [entry] = pending.splice(index, 1);
      mcxPreviewTouchForget(entry);
      // 前の表示の通知が届いていなかった場合は、前に止めた動画を再開する
      if (shown) shown.resume?.();
      shown = entry;
      updateHold();
    },
    onPlaying(requestId) {
      // GIF は無音なので元の画面の動画を止めない
      if (
        shown?.requestId !== requestId ||
        shown.target.kind !== "video" ||
        shown.resume
      ) {
        return;
      }
      shown.resume = mcxPreviewHoldVideos(shown.target.element);
    },
    onClosed(requestId) {
      if (shown?.requestId === requestId) finish();
    },
    onPopupSelected(requestId) {
      if (shown?.requestId !== requestId) return;
      // 「ポップアップで表示」は、ページの長押しメニューと同じくカラムの動画を止める
      shown.target.element.querySelector("video")?.pause();
      finish();
    },
    dispose() {
      for (const [type, listener, options] of listeners) {
        window.removeEventListener(type, listener, options);
      }
      for (const entry of pending) mcxPreviewTouchForget(entry);
      pending = [];
      finish();
    },
  };
}
