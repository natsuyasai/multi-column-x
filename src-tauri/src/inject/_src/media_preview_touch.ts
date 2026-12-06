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

interface McxPreviewTouchRequest {
  requestId: number;
  target: McxPreviewTarget;
  /** 拡大表示の再生中に一時停止した動画を再開する */
  resume: (() => void) | null;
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

export function mcxPreviewStartTouch(): void {
  let touch = MCX_PREVIEW_INITIAL_TOUCH_STATE;
  let pressed: EventTarget | null = null;
  let current: McxPreviewTouchRequest | null = null;
  let lastRequestId = 0;

  function dispatch(input: McxPreviewTouchInput): McxPreviewTouchResult {
    const result = mcxPreviewTouchReduce(touch, input);
    touch = result.state;
    return result;
  }

  function findTarget(node: EventTarget | null): McxPreviewTarget | null {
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

  function request(target: McxPreviewTarget): void {
    current?.resume?.();
    // ページを読み込み直しても番号が戻らないようにする
    lastRequestId = Math.max(lastRequestId + 1, Date.now());
    const requestId = lastRequestId;
    current = { requestId, target, resume: null };
    window.__mcxMediaPreviewHold = true;
    window.__mcxMediaPreviewBridge?.postMessage(
      JSON.stringify({
        type: "openMediaPreview",
        payload: JSON.stringify(mcxPreviewTouchPayload(requestId, target)),
      }),
    );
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
      // 要求が捨てられた場合は閉じた通知が来ない。表示中はページに指が届かないため、
      // 次に指を置いた時点で自動更新の持ち越しをやめる
      window.__mcxMediaPreviewHold = false;
    }
    dispatch({
      type: "start",
      touches: event.touches.length,
      x: first.clientX,
      y: first.clientY,
      now: Date.now(),
      onTarget: findTarget(event.target) !== null,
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
    const target = findTarget(pressedElement());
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

  /** 要求の後始末。自動更新の持ち越しもやめる。 */
  function finish(): void {
    current?.resume?.();
    current = null;
    window.__mcxMediaPreviewHold = false;
  }

  window.__mcxMediaPreviewTouch = {
    // ビルド後の起動スクリプトに長押しの拡大表示が含まれるかを見分ける目印
    id: "mcx-media-preview-touch",
    onPlaying(requestId) {
      // GIF は無音なので元の画面の動画を止めない
      if (
        current?.requestId !== requestId ||
        current.target.kind !== "video" ||
        current.resume
      ) {
        return;
      }
      current.resume = mcxPreviewHoldVideos(current.target.element);
    },
    onClosed(requestId) {
      if (current?.requestId === requestId) finish();
    },
    onPopupSelected(requestId) {
      if (current?.requestId !== requestId) return;
      // 「ポップアップで表示」は、ページの長押しメニューと同じくカラムの動画を止める
      current.target.element.querySelector("video")?.pause();
      finish();
    },
    dispose() {
      for (const [type, listener, options] of listeners) {
        window.removeEventListener(type, listener, options);
      }
      finish();
    },
  };
}
