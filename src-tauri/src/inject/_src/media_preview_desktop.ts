// PC のホバーによる拡大表示の配線（イベント、待ち時間、本体への要求と監視）。
// このファイルを import してよいのは media_preview エントリだけ。

import {
  MCX_PREVIEW_DWELL_MS,
  MCX_PREVIEW_INITIAL_HOVER_STATE,
  mcxPreviewReduce,
  type McxPreviewHoverInput,
} from "./media_preview_hover_logic";
import { mcxPreviewImageUrl, mcxPreviewVideoUrl } from "./media_preview_source";
import { mcxPreviewCreateSpinner } from "./media_preview_spinner";
import {
  mcxPreviewFindTarget,
  type McxPreviewTarget,
} from "./media_preview_target";
import { mcxPreviewHoldVideos } from "./media_preview_video_hold";

// コマンド名定数の一覧は constants.ts を参照
const MCX_PREVIEW_SHOW_COMMAND = "show_media_preview";
const MCX_PREVIEW_KEEP_COMMAND = "keep_media_preview";
const MCX_PREVIEW_CLOSE_COMMAND = "close_media_preview";
/** 表示を要求している間、対象を確かめて生存を知らせる間隔（ms）。 */
const MCX_PREVIEW_MONITOR_MS = 200;
/** 元のメディアの位置や大きさがこれを超えて変わったら閉じる（px）。 */
const MCX_PREVIEW_RECT_TOLERANCE_PX = 8;
/** 右クリックで開くメニュー（context_menu.ts と video_long_press_menu.ts）。閉じると DOM から消える。 */
const MCX_PREVIEW_MENU_SELECTOR = "#tv-context-menu, #tv-video-long-press-menu";

interface McxPreviewRequest {
  requestId: number;
  target: McxPreviewTarget;
  /** 要求した時点の元のメディアの位置と大きさ */
  rect: DOMRect;
  accepted: boolean;
  /** 拡大表示の再生中に一時停止した動画を再開する */
  resumeVideos: (() => void) | null;
}

/** Tauri のコマンドを呼ぶ。IPC が無い環境では失敗を返す。 */
function mcxPreviewDesktopInvoke(
  command: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const call = window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
  return call
    ? call(command, args)
    : Promise.reject(new Error("Tauri IPC is not available"));
}

function mcxPreviewDesktopFindTarget(
  node: EventTarget | null,
): McxPreviewTarget | null {
  if (!(node instanceof Element)) return null;
  return mcxPreviewFindTarget(node, {
    pathname: window.location.pathname,
    blurEnabled: window.__multiColumnXConfig?.blurImageEnabled === true,
  });
}

function mcxPreviewDesktopIsMenuOpen(): boolean {
  return document.querySelector(MCX_PREVIEW_MENU_SELECTOR) !== null;
}

interface McxPreviewVisibleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 画面内に見えている部分。 */
function mcxPreviewDesktopVisibleRect(rect: DOMRect): McxPreviewVisibleRect {
  const x = Math.max(rect.left, 0);
  const y = Math.max(rect.top, 0);
  return {
    x,
    y,
    width: Math.min(rect.right, window.innerWidth) - x,
    height: Math.min(rect.bottom, window.innerHeight) - y,
  };
}

export function mcxPreviewDesktopIsSamePlace(a: DOMRect, b: DOMRect): boolean {
  return [
    a.left - b.left,
    a.top - b.top,
    a.width - b.width,
    a.height - b.height,
  ].every(
    (difference) => Math.abs(difference) <= MCX_PREVIEW_RECT_TOLERANCE_PX,
  );
}

/**
 * 表示してよい対象なら、その位置と画面内に見えている部分を返す。
 * 対象が変わった・メニューが開いている・画面内に見えていない場合は null。
 */
function mcxPreviewDesktopShowablePlace(
  target: McxPreviewTarget | null,
  key: string,
): { rect: DOMRect; visible: McxPreviewVisibleRect } | null {
  const rect = target?.element.getBoundingClientRect();
  const visible = rect && mcxPreviewDesktopVisibleRect(rect);
  if (
    !target ||
    !rect ||
    !visible ||
    target.key !== key ||
    mcxPreviewDesktopIsMenuOpen() ||
    visible.width < 1 ||
    visible.height < 1
  ) {
    return null;
  }
  return { rect, visible };
}

/** 表示中の要求の対象が、同じ場所でカーソルの下にあり続けているか。 */
function mcxPreviewDesktopIsStillShown(
  target: McxPreviewTarget | null,
  request: McxPreviewRequest,
): target is McxPreviewTarget {
  return (
    target !== null &&
    target.key === request.target.key &&
    !mcxPreviewDesktopIsMenuOpen() &&
    mcxPreviewDesktopIsSamePlace(
      target.element.getBoundingClientRect(),
      request.rect,
    )
  );
}

/** 本体へ送る表示の要求。 */
function mcxPreviewDesktopShowRequest(
  requestId: number,
  target: McxPreviewTarget,
  pointer: { x: number; y: number },
  visible: McxPreviewVisibleRect,
  waitStartedAt: number,
): Record<string, unknown> {
  return {
    requestId,
    kind: target.kind,
    thumbnailUrl: target.thumbnailUrl,
    sourceUrl:
      target.kind === "photo"
        ? mcxPreviewImageUrl(target.thumbnailUrl)
        : mcxPreviewVideoUrl(target),
    pointerX: pointer.x,
    pointerY: pointer.y,
    mediaX: visible.x,
    mediaY: visible.y,
    mediaWidth: visible.width,
    mediaHeight: visible.height,
    devicePixelRatio: window.devicePixelRatio,
    naturalWidth: target.naturalWidth,
    naturalHeight: target.naturalHeight,
    waitStartedAt,
  };
}

/** 観測するイベントと、それをホバーの状態への入力に変えるリスナー。 */
function mcxPreviewDesktopListeners(
  pointer: { x: number; y: number },
  dispatch: (input: McxPreviewHoverInput) => void,
): [string, (event: Event) => void][] {
  return [
    [
      "pointermove",
      (event) => {
        const move = event as PointerEvent;
        pointer.x = move.clientX;
        pointer.y = move.clientY;
        dispatch({
          type: "move",
          x: move.screenX,
          y: move.screenY,
          key: mcxPreviewDesktopFindTarget(move.target)?.key ?? null,
          pointerType: move.pointerType,
          buttons: move.buttons,
          menuOpen: mcxPreviewDesktopIsMenuOpen(),
        });
      },
    ],
    [
      "pointerdown",
      (event) =>
        dispatch({
          type: "press",
          key: mcxPreviewDesktopFindTarget(event.target)?.key ?? null,
        }),
    ],
    [
      "contextmenu",
      (event) =>
        dispatch({
          type: "press",
          key: mcxPreviewDesktopFindTarget(event.target)?.key ?? null,
        }),
    ],
    [
      "pointerout",
      (event) => {
        // カーソルがページの外へ出た
        if ((event as PointerEvent).relatedTarget === null) {
          dispatch({ type: "leave" });
        }
      },
    ],
    // window の blur はアプリ内の別の場所の操作でも起きるため使わない
    [
      "visibilitychange",
      () => {
        // 通知の自動更新は、表示状態を偽装してこのイベントを送る（auto_reload.ts）
        if (window.__mcxFakingVisibility) return;
        if (document.visibilityState === "hidden") dispatch({ type: "leave" });
      },
    ],
    ["pagehide", () => dispatch({ type: "leave" })],
    ["scroll", () => dispatch({ type: "invalidate" })],
    ["resize", () => dispatch({ type: "invalidate" })],
  ];
}

export function mcxPreviewStartDesktop(): void {
  let hover = MCX_PREVIEW_INITIAL_HOVER_STATE;
  const pointer = { x: 0, y: 0 };
  let dwellTimer: ReturnType<typeof setTimeout> | null = null;
  let waitStartedAt = 0;
  let monitorTimer: ReturnType<typeof setInterval> | null = null;
  let current: McxPreviewRequest | null = null;
  let lastRequestId = 0;
  const spinner = mcxPreviewCreateSpinner();

  function targetUnderPointer(): McxPreviewTarget | null {
    return mcxPreviewDesktopFindTarget(
      document.elementFromPoint(pointer.x, pointer.y),
    );
  }

  function cancelDwell(): void {
    if (dwellTimer !== null) clearTimeout(dwellTimer);
    dwellTimer = null;
  }

  function dispatch(input: McxPreviewHoverInput): void {
    const result = mcxPreviewReduce(hover, input);
    hover = result.state;
    let waitRestarted = false;
    for (const action of result.actions) {
      switch (action.type) {
        case "startTimer":
          waitRestarted = true;
          cancelDwell();
          // 本体はこの時刻で、アプリが非アクティブの間に数え始めた待ちを見分ける
          waitStartedAt = Date.now();
          dwellTimer = setTimeout(
            () => dispatch({ type: "timer" }),
            MCX_PREVIEW_DWELL_MS,
          );
          break;
        case "cancelTimer":
          cancelDwell();
          break;
        case "show":
          show(action.key);
          break;
        case "close":
          finishRequest(true);
          break;
      }
    }
    syncSpinner(waitRestarted);
  }

  /**
   * 待ちの間だけスピナーを出す。取り消しと数え直しが同じ処理で続く場合に
   * 消えた状態を経ないよう、処理の最後に待ちの状態を見て決める。
   */
  function syncSpinner(waitRestarted: boolean): void {
    if (hover.pendingKey === null) spinner.hide();
    else if (waitRestarted) spinner.show(pointer.x, pointer.y);
  }

  /** 要求の後始末。本体の側で閉じた場合は閉じる要求を送らない。 */
  function finishRequest(sendClose: boolean): void {
    if (!current) return;
    const { requestId, resumeVideos } = current;
    current = null;
    // クリックで閉じる場合に、元の画面がクリックを受ける時点で再生中に戻しておく
    resumeVideos?.();
    if (monitorTimer !== null) clearInterval(monitorTimer);
    monitorTimer = null;
    window.__mcxMediaPreviewHold = false;
    if (sendClose) {
      mcxPreviewDesktopInvoke(MCX_PREVIEW_CLOSE_COMMAND, { requestId }).catch(
        () => {},
      );
    }
  }

  function end(requestId: number): void {
    if (current?.requestId !== requestId) return;
    dispatch({ type: "ended" });
    finishRequest(false);
  }

  function show(key: string): void {
    // 待っている間に下の内容が変わっていないかを確かめる
    const target = targetUnderPointer();
    const place = mcxPreviewDesktopShowablePlace(target, key);
    if (!target || !place) {
      dispatch({ type: "invalidate" });
      return;
    }
    const { rect, visible } = place;
    // ページを読み込み直しても番号が戻らないようにする
    lastRequestId = Math.max(lastRequestId + 1, Date.now());
    const requestId = lastRequestId;
    current = {
      requestId,
      target,
      rect,
      accepted: false,
      resumeVideos: null,
    };
    window.__mcxMediaPreviewHold = true;
    monitorTimer = setInterval(monitor, MCX_PREVIEW_MONITOR_MS);
    const request = mcxPreviewDesktopShowRequest(
      requestId,
      target,
      pointer,
      visible,
      waitStartedAt,
    );
    mcxPreviewDesktopInvoke(MCX_PREVIEW_SHOW_COMMAND, { request }).then(
      (accepted) => {
        if (current?.requestId !== requestId) return;
        if (accepted === true) current.accepted = true;
        else end(requestId);
      },
      () => end(requestId),
    );
  }

  /** 拡大表示で再生が始まった。GIF は無音なので元の画面の動画を止めない。 */
  function holdVideos(requestId: number): void {
    if (
      current?.requestId !== requestId ||
      current.target.kind !== "video" ||
      current.resumeVideos
    ) {
      return;
    }
    current.resumeVideos = mcxPreviewHoldVideos(current.target.element);
  }

  function monitor(): void {
    if (!current) return;
    const target = targetUnderPointer();
    if (!mcxPreviewDesktopIsStillShown(target, current)) {
      dispatch({ type: "invalidate" });
      return;
    }
    // X は再描画で要素を作り直すため、現在の要素を覚え直す
    current.target = target;
    const { requestId, accepted } = current;
    mcxPreviewDesktopInvoke(MCX_PREVIEW_KEEP_COMMAND, { requestId }).then(
      (alive) => {
        // 受け付けられる前の false は、表示要求より先に処理されただけ
        if (accepted && alive === false) end(requestId);
      },
      () => {},
    );
  }

  const listeners = mcxPreviewDesktopListeners(pointer, dispatch);
  // 元の操作を変えないよう、観測するだけにする
  const options: AddEventListenerOptions = { capture: true, passive: true };
  for (const [type, listener] of listeners) {
    window.addEventListener(type, listener, options);
  }

  window.__mcxMediaPreview = {
    // ビルド後の起動スクリプトに拡大表示が含まれるかを見分ける目印
    id: "mcx-media-preview-hover",
    onClosed: end,
    onPlaying: holdVideos,
    dispose() {
      for (const [type, listener] of listeners) {
        window.removeEventListener(type, listener, options);
      }
      cancelDwell();
      finishRequest(false);
      spinner.dispose();
    },
  };
}
