// @vitest-environment-options { "url": "https://x.com/home" }
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./i18n";
import "./dom_observer";
import "./compose_dom";
import { q, trackObservers } from "./compose_test_dom";

const PIN = "#tv-compose-pin-button";
const OWN_LABEL = "compose-test";

const invoke =
  vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();
const listen = vi.fn();
let emitChanged: (enabled: boolean) => void;
let getResult: () => Promise<unknown>;
let setResult: (enabled: boolean) => Promise<unknown>;

async function openWindow(mode: "window" | "column" = "window"): Promise<void> {
  window.__mcxComposeMode = mode;
  vi.resetModules();
  await import("./compose_window");
}

/** 非同期の応答（問い合わせ・保存の失敗）が表示へ反映されるまで待つ */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pinState(): { pressed: string | null; text: string | null } {
  return {
    pressed: q(PIN).getAttribute("aria-pressed"),
    text: q(PIN).textContent,
  };
}

const ON = { pressed: "true", text: "☑ 投稿後も開いておく" };
const OFF = { pressed: "false", text: "☐ 投稿後も開いておく" };

function setCalls(): unknown[] {
  return invoke.mock.calls
    .filter(([cmd]) => cmd === "set_compose_keep_open")
    .map(([, args]) => args);
}

let disconnectObservers: () => void;

beforeEach(() => {
  disconnectObservers = trackObservers();
  document.body.innerHTML = '<div id="tv-popup-toolbar"></div>';
  getResult = () => Promise.resolve(true);
  setResult = () => Promise.resolve();
  invoke.mockReset().mockImplementation((cmd, args) => {
    if (cmd === "get_compose_keep_open") return getResult();
    return setResult(args?.enabled as boolean);
  });
  listen.mockReset().mockImplementation((_event, handler) => {
    emitChanged = (enabled) => handler({ event: "", payload: enabled });
    return Promise.resolve(() => {});
  });
  window.__TAURI__ = { core: { invoke }, event: { listen } };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWebview: { label: OWN_LABEL } },
  };
  window.__mcxI18n?.setLang("ja");
});

afterEach(() => {
  disconnectObservers();
  window.__TAURI__ = undefined;
  window.__TAURI_INTERNALS__ = undefined;
});

describe("投稿ウィンドウのピン留めボタン", () => {
  it.each([
    ["オン", true, ON],
    ["オフ", false, OFF],
  ])("ピン留めボタンは現在の値を表示する（%s）", async (_, value, expected) => {
    getResult = () => Promise.resolve(value);

    await openWindow();
    await settle();

    expect(pinState()).toEqual(expected);
    expect(q(PIN).parentElement).toBe(q("#tv-popup-toolbar"));
  });

  it("値を取得できるまではオンとして表示する", async () => {
    getResult = () => new Promise(() => {});

    await openWindow();
    await settle();

    expect(pinState()).toEqual(ON);
  });

  it("ピン留めボタンを押すと値が切り替わって保存される", async () => {
    await openWindow();
    await settle();

    q(PIN).click();
    await settle();

    expect(pinState()).toEqual(OFF);
    expect(setCalls()).toEqual([{ enabled: false }]);
  });

  it("保存の要求に失敗したら表示を元に戻す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setResult = () => Promise.reject(new Error("denied"));
    await openWindow();
    await settle();

    q(PIN).click();
    await settle();

    expect(pinState()).toEqual(ON);
  });

  it("続けて 2 回押したとき、最後に押した値になる", async () => {
    await openWindow();
    await settle();

    q(PIN).click();
    q(PIN).click();
    await settle();

    expect(pinState()).toEqual(ON);
    expect(setCalls()).toEqual([{ enabled: false }, { enabled: true }]);
  });

  it("続けて 2 回押して先の保存だけが失敗しても、最後に押した値になる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setResult = (enabled) =>
      enabled ? Promise.resolve() : Promise.reject(new Error("failed"));
    await openWindow();
    await settle();

    q(PIN).click();
    q(PIN).click();
    await settle();

    expect(pinState()).toEqual(ON);
  });

  it("続けて 2 回押した保存がどちらも失敗したら保存済みの値に戻る", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setResult = () => Promise.reject(new Error("failed"));
    await openWindow();
    await settle();

    q(PIN).click();
    q(PIN).click();
    await settle();

    expect(pinState()).toEqual(ON);
  });

  it("値の取得より先に押したときは遅れて届いた値で戻さない", async () => {
    let resolveGet: (value: boolean) => void = () => {};
    getResult = () => new Promise((resolve) => (resolveGet = resolve));
    await openWindow();

    q(PIN).click();
    resolveGet(true);
    await settle();

    expect(pinState()).toEqual(OFF);
  });

  it("設定が変わると開いている投稿ウィンドウにすぐ反映される", async () => {
    await openWindow();
    await settle();

    emitChanged(false);

    expect(pinState()).toEqual(OFF);
    expect(listen).toHaveBeenCalledExactlyOnceWith(
      "compose-keep-open-changed",
      expect.any(Function),
      { target: OWN_LABEL },
    );
  });

  it("表示言語を切り替えるとピン留めボタンの文言が追従する", async () => {
    await openWindow();

    window.__mcxI18n?.setLang("en");

    expect(q(PIN).textContent).toBe("☑ Keep open after posting");
  });

  it("投稿カラムにはピン留めボタンを足さない", async () => {
    await openWindow("column");

    expect(document.querySelector(PIN)).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
