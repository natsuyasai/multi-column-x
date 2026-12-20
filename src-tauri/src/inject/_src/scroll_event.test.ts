// scroll_event.ts は IIFE のため import 時に window へ capture 付きの wheel リスナーが
// 登録される。横方向の移動量を requestAnimationFrame で1フレームに間引いて
// window.__TAURI__.core.invoke("report_webview_scroll", { delta }) へ転送する。
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const invokeMock = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);

function wheel(deltaX: number, deltaY: number, shiftKey = false): void {
  window.dispatchEvent(
    new WheelEvent("wheel", { deltaX, deltaY, shiftKey, cancelable: true }),
  );
}

function scrollableX(opts: {
  scrollWidth: number;
  clientWidth: number;
  scrollLeft?: number;
}): HTMLElement {
  document.body.innerHTML = "";
  const outer = document.createElement("div");
  outer.style.overflowX = "auto";
  Object.defineProperty(outer, "scrollWidth", { value: opts.scrollWidth });
  Object.defineProperty(outer, "clientWidth", { value: opts.clientWidth });
  outer.scrollLeft = opts.scrollLeft ?? 0;
  const inner = document.createElement("div");
  outer.appendChild(inner);
  document.body.appendChild(outer);
  return inner;
}

function wheelOn(target: Element, deltaX: number, deltaY: number): WheelEvent {
  const event = new WheelEvent("wheel", {
    deltaX,
    deltaY,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

function flushAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

describe("inject/scroll_event", () => {
  beforeAll(async () => {
    window.__TAURI__ = { core: { invoke: invokeMock } };
    await import("./scroll_event");
  });

  beforeEach(() => {
    invokeMock.mockClear();
  });

  it("横ホイールでreport_webview_scrollを呼ぶ", async () => {
    wheel(100, 0);
    await flushAnimationFrame();

    expect(invokeMock).toHaveBeenCalledWith("report_webview_scroll", {
      delta: 100,
    });
  });

  it("横にスクロールできる要素（写真のカルーセル）の上では中継せず X に任せる", async () => {
    const carousel = scrollableX({ scrollWidth: 900, clientWidth: 300 });
    const event = wheelOn(carousel, 100, 0);
    await flushAnimationFrame();

    expect(event.defaultPrevented).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("カルーセルの端に達していて、その方向に動けないときは中継する", async () => {
    const carousel = scrollableX({
      scrollWidth: 900,
      clientWidth: 300,
      scrollLeft: 600,
    });
    const event = wheelOn(carousel, 100, 0);
    await flushAnimationFrame();

    expect(event.defaultPrevented).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("report_webview_scroll", {
      delta: 100,
    });
  });

  it("横にスクロールできない要素の上では従来どおり中継する", async () => {
    const plain = scrollableX({ scrollWidth: 300, clientWidth: 300 });
    const event = wheelOn(plain, 100, 0);
    await flushAnimationFrame();

    expect(event.defaultPrevented).toBe(true);
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("縦ホイールでは呼ばない", async () => {
    wheel(0, 100);
    await flushAnimationFrame();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("Shift押下中の縦ホイールは横スクロールとして転送する", async () => {
    wheel(0, 80, true);
    await flushAnimationFrame();

    expect(invokeMock).toHaveBeenCalledWith("report_webview_scroll", {
      delta: 80,
    });
  });

  it("1フレーム内の複数回のホイールは合算して1回だけ報告する", async () => {
    wheel(50, 0);
    wheel(30, 0);
    await flushAnimationFrame();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("report_webview_scroll", {
      delta: 80,
    });
  });
});
