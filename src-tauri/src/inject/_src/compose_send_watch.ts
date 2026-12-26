// compose_send_watch.ts
/// <reference path="./types.d.ts" />
//
// 投稿の送信の開始と終了を観測する（新しい画面は fetch、以前の画面は XHR）。
// ステータス・ヘッダー・本文は読まず、X が受け取る Promise・応答・例外は変えない。
// compose_window のエントリからだけ import する。
import { isComposeSendUrl } from "./compose_autoclose_logic";

type ComposeSendXhr = XMLHttpRequest & { __mcxComposeSendUrl?: string };

// 送信でなければ null。開始を通知し、終了を通知する関数を返す
function beginComposeSend(url: () => string): (() => void) | null {
  try {
    const listener = window.__mcxComposeSendListener;
    if (!listener || !isComposeSendUrl(url(), location.href)) return null;
    listener.sendStarted();
    return () => {
      try {
        listener.sendFinished();
      } catch {
        // 観測の失敗で元の通信を壊さない
      }
    };
  } catch {
    // 観測の失敗で元の通信を壊さない
    return null;
  }
}

function composeSendFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function patchComposeSendFetch(): void {
  if (typeof window.fetch !== "function") return;
  const origFetch = window.fetch;
  window.fetch = function (
    this: unknown,
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const promise = origFetch.call(this, input, init);
    const finish = beginComposeSend(() => composeSendFetchUrl(input));
    if (finish) promise.then(finish, finish);
    return promise;
  } as typeof window.fetch;
}

function patchComposeSendXhr(): void {
  const proto = XMLHttpRequest.prototype;
  const origOpen = proto.open as (
    this: XMLHttpRequest,
    ...args: unknown[]
  ) => void;
  const origSend = proto.send as (
    this: XMLHttpRequest,
    ...args: unknown[]
  ) => void;

  proto.open = function (this: ComposeSendXhr, ...args: unknown[]) {
    try {
      this.__mcxComposeSendUrl = String(args[1]);
    } catch {
      // 観測の失敗で元の通信を壊さない
    }
    return origOpen.apply(this, args);
  } as typeof proto.open;

  proto.send = function (this: ComposeSendXhr, ...args: unknown[]) {
    const finish = beginComposeSend(() => this.__mcxComposeSendUrl ?? "");
    if (!finish) return origSend.apply(this, args);
    // load・error・abort・timeout のどれでも loadend が来る
    this.addEventListener("loadend", finish, { once: true });
    try {
      return origSend.apply(this, args);
    } catch (error) {
      // 送れなかったときは loadend が来ない
      this.removeEventListener("loadend", finish);
      finish();
      throw error;
    }
  } as typeof proto.send;
}

/** 通信の差し替えは 1 回だけ行い、再注入では通知先だけを差し替える */
export function installComposeSendWatch(
  listener: NonNullable<Window["__mcxComposeSendListener"]>,
): void {
  window.__mcxComposeSendListener = listener;
  if (window.__mcxComposeSendPatched) return;
  window.__mcxComposeSendPatched = true;
  patchComposeSendFetch();
  patchComposeSendXhr();
}
