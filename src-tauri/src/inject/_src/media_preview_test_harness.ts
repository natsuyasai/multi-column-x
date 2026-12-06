// 拡大表示の配線のテストで使う、画面とカーソルと本体（IPC）の代役（本番のコードからは import しない）。
// jsdom は要素の配置を持たないため、カーソルの下の要素と矩形はテストが指定する。
import { vi } from "vitest";

export const invokeMock =
  vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();

export interface SentRequest {
  requestId: number;
  kind: string;
  thumbnailUrl: string;
  sourceUrl: string | null;
  pointerX: number;
  pointerY: number;
  mediaX: number;
  mediaY: number;
  mediaWidth: number;
  mediaHeight: number;
  devicePixelRatio: number;
  naturalWidth: number;
  naturalHeight: number;
  waitStartedAt: number;
}

function callsOf(command: string): Record<string, unknown>[] {
  return invokeMock.mock.calls
    .filter(([cmd]) => cmd === command)
    .map(([, args]) => args ?? {});
}

export function showRequests(): SentRequest[] {
  return callsOf("show_media_preview").map(
    (args) => args.request as SentRequest,
  );
}

export function closedIds(): number[] {
  return callsOf("close_media_preview").map((args) => args.requestId as number);
}

export function keptIds(): number[] {
  return callsOf("keep_media_preview").map((args) => args.requestId as number);
}

let underPointer: Element | null = null;

/** 本体は表示も生存通知も受け付ける。 */
export function resetScreen(): void {
  underPointer = null;
  invokeMock.mockReset();
  invokeMock.mockImplementation(() => Promise.resolve(true));
  window.__TAURI__ = { core: { invoke: invokeMock } };
  document.elementFromPoint = () => underPointer ?? document.body;
}

export function placeUnderPointer(target: Element | null): void {
  underPointer = target;
}

export function setRect(
  target: Element,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const rect = {
    x,
    y,
    width,
    height,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
  } as DOMRect;
  target.getBoundingClientRect = () => rect;
}

export interface PointerOptions {
  pointerType?: string;
  buttons?: number;
  button?: number;
  relatedTarget?: Element | null;
}

export function pointer(
  type: string,
  target: Element,
  x = 150,
  y = 150,
  options: PointerOptions = {},
): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    screenX: x + 1000,
    screenY: y + 500,
    buttons: options.buttons ?? 0,
    button: options.button ?? 0,
    relatedTarget: options.relatedTarget ?? null,
  });
  Object.defineProperty(event, "pointerType", {
    value: options.pointerType ?? "mouse",
  });
  target.dispatchEvent(event);
  return event;
}

/** カーソルを target の上の (x, y) へ動かす。 */
export function moveTo(
  target: Element,
  x = 150,
  y = 150,
  options: PointerOptions = {},
): void {
  placeUnderPointer(target);
  pointer("pointermove", target, x, y, options);
}

/** メディアの無い所から target の上へカーソルを動かす。 */
export function hoverOver(
  target: Element,
  x = 150,
  y = 150,
  options: PointerOptions = {},
): void {
  moveTo(document.body, 10, 10, options);
  moveTo(target, x, y, options);
}

export function wait(ms: number): Promise<unknown> {
  return vi.advanceTimersByTimeAsync(ms);
}

type ListenerCall = Parameters<typeof window.addEventListener>;

/**
 * inject のリスナーは vi.resetModules をまたいで window / document に残るため、
 * 登録を追跡してテストごとに取り外す。戻り値は取り外す関数。
 */
export function trackListeners(): () => void {
  const targets: (Window | Document)[] = [window, document];
  const removers = targets.map((target) => {
    const spy = vi.spyOn(target, "addEventListener");
    return () => {
      for (const [type, listener, options] of spy.mock
        .calls as ListenerCall[]) {
        target.removeEventListener(type, listener, options);
      }
      spy.mockRestore();
    };
  });
  return () => removers.forEach((remove) => remove());
}

/** 拡大表示が残したものを片付ける。 */
export function disposeMediaPreview(): void {
  window.__mcxMediaPreview?.dispose();
  delete window.__mcxMediaPreview;
  delete window.__mcxMediaPreviewHold;
  delete window.__mcxMediaPreviewEnabled;
  window.__mcxMediaPreviewTouch?.dispose();
  delete window.__mcxMediaPreviewTouch;
  delete window.__mcxMediaPreviewAndroid;
  delete window.__mcxMediaPreviewBridge;
  delete window.__mcxVideoMenuInfo;
  delete window.__multiColumnXConfig;
  // __TAURI__ はテストの共通設定が削除できない形で定義するため、値だけを消す
  window.__TAURI__ = undefined;
}
