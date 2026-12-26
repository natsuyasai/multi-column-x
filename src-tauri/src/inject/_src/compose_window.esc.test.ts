// @vitest-environment-options { "url": "https://x.com/home" }
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./i18n";
import "./compose_dom";
import {
  element,
  newComposerForm,
  q,
  stubShown,
  trackObservers,
} from "./compose_test_dom";

const invoke = vi.fn((_cmd: string, _args?: Record<string, unknown>) =>
  Promise.resolve<unknown>(undefined),
);
// 読み込みのたびに増えるキー操作の監視を、次のテストへ持ち越さない
const added: [EventTarget, Parameters<EventTarget["addEventListener"]>][] = [];

function trackListeners(target: EventTarget): void {
  const original = target.addEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation((...args) => {
    added.push([target, args]);
    original(...args);
  });
}

async function openPopup(options: {
  escClose: boolean;
  composeWindow: boolean;
}): Promise<void> {
  window.__mcxEscCloseEnabled = options.escClose;
  window.__mcxComposeMode = options.composeWindow ? "window" : undefined;
  vi.resetModules();
  await import("./popup_toolbar");
  if (options.composeWindow) await import("./compose_window");
}

function pressEscape(init: KeyboardEventInit = {}): void {
  q("textarea").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...init }),
  );
}

function closeCount(): number {
  return invoke.mock.calls.filter(([cmd]) => cmd === "close_popup_window")
    .length;
}

function isClosed(): boolean {
  return closeCount() > 0;
}

// X のキー操作の監視（起動スクリプトより後に登録される）
function listenAsX(type: "keydown" | "keyup" = "keydown") {
  const received = vi.fn();
  window.addEventListener(type, received, true);
  q("textarea").addEventListener(type, received);
  return received;
}

const LAYERS: [string, string][] = [
  ["絵文字の画面", '<div role="dialog">emoji</div>'],
  ["入力候補", '<div role="listbox">@user</div>'],
  [
    "連続投稿ダイアログ",
    `<div role="dialog" aria-modal="true">${newComposerForm()}</div>`,
  ],
];

let disconnectObservers: () => void;

beforeEach(() => {
  disconnectObservers = trackObservers();
  stubShown();
  trackListeners(document);
  trackListeners(window);
  invoke.mockClear();
  window.__TAURI__ = { core: { invoke } };
  window.__mcxTargetHref = "";
  // 下部バーはアカウントがあるときだけ作られ、Esc の監視もそのときに付く
  window.__mcxAccounts = [{ id: "acc1", label: "アカウント1", color: "#fff" }];
  document.body.innerHTML = `<main>${newComposerForm()}</main>`;
});

afterEach(() => {
  disconnectObservers();
  added.splice(0).forEach(([target, [type, listener, options]]) => {
    target.removeEventListener(type, listener, options);
  });
  vi.restoreAllMocks();
  document.getElementById("tv-popup-toolbar")?.remove();
  window.__TAURI__ = undefined;
  history.pushState(null, "", "/home");
});

describe("Esc で投稿ウィンドウが閉じるかは画面の状態と設定で決まる", () => {
  it("設定オンで付属の画面が無ければ閉じる", async () => {
    await openPopup({ escClose: true, composeWindow: true });

    pressEscape();

    expect(isClosed()).toBe(true);
  });

  it.each(LAYERS)("設定オンでも%sが開いていれば閉じない", async (_, layer) => {
    await openPopup({ escClose: true, composeWindow: true });
    document.body.appendChild(element(layer));

    pressEscape();

    expect(isClosed()).toBe(false);
  });

  it.each([
    ["変換中", { isComposing: true }],
    ["変換の確定直後", { keyCode: 229 }],
  ])("設定オンでも日本語%sは閉じない", async (_, init) => {
    await openPopup({ escClose: true, composeWindow: true });

    pressEscape(init);

    expect(isClosed()).toBe(false);
  });

  it("X が Esc を先に受けて画面を閉じた場合でも閉じない", async () => {
    await openPopup({ escClose: true, composeWindow: true });
    const layer = element('<div role="dialog">emoji</div>');
    document.body.appendChild(layer);
    q("textarea").addEventListener("keydown", () => layer.remove());

    pressEscape();

    expect(layer.isConnected).toBe(false);
    expect(isClosed()).toBe(false);
  });

  it("付属の画面を閉じた次の Esc では閉じる", async () => {
    await openPopup({ escClose: true, composeWindow: true });
    const layer = element('<div role="dialog">emoji</div>');
    document.body.appendChild(layer);
    pressEscape();
    layer.remove();

    pressEscape();

    expect(isClosed()).toBe(true);
  });

  it("設定オフなら閉じない", async () => {
    await openPopup({ escClose: false, composeWindow: true });

    pressEscape();

    expect(isClosed()).toBe(false);
  });
});

describe("投稿ウィンドウを閉じる Esc は X に渡さない", () => {
  it("閉じるときは X が受け取らず閉じる要求は 1 回だけになる", async () => {
    await openPopup({ escClose: true, composeWindow: true });
    const received = listenAsX();
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });

    q("textarea").dispatchEvent(event);

    expect(received).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(closeCount()).toBe(1);
  });

  it("閉じる Esc はキーを離した操作も X に渡さない", async () => {
    await openPopup({ escClose: true, composeWindow: true });
    const received = listenAsX("keyup");
    pressEscape();

    q("textarea").dispatchEvent(
      new KeyboardEvent("keyup", { key: "Escape", bubbles: true }),
    );

    expect(received).not.toHaveBeenCalled();
  });

  it.each([
    ["付属の画面が開いている", true, {}, '<div role="dialog">emoji</div>'],
    ["日本語の変換中", true, { isComposing: true }, ""],
    ["設定オフ", false, {}, ""],
  ])("%sときは X にそのまま渡す", async (_, escClose, init, layer) => {
    await openPopup({ escClose, composeWindow: true });
    if (layer) document.body.appendChild(element(layer));
    const received = listenAsX();
    const receivedUp = listenAsX("keyup");

    pressEscape(init);
    q("textarea").dispatchEvent(
      new KeyboardEvent("keyup", { key: "Escape", bubbles: true }),
    );

    expect(received).toHaveBeenCalledTimes(2);
    expect(receivedUp).toHaveBeenCalledTimes(2);
    expect(isClosed()).toBe(false);
  });

  it.each(["/compose/post", "/i/foundmedia/search"])(
    "ページとして開いた付属の画面では閉じずに X へ渡す（%s）",
    async (path) => {
      await openPopup({ escClose: true, composeWindow: true });
      history.pushState(null, "", path);
      const received = listenAsX();

      pressEscape();

      expect(received).toHaveBeenCalled();
      expect(isClosed()).toBe(false);
    },
  );
});

describe("通常のポップアップの Esc の動きは変わらない", () => {
  it("画面が開いていても変換中でも閉じる", async () => {
    await openPopup({ escClose: true, composeWindow: false });
    document.body.appendChild(element('<div role="dialog">emoji</div>'));

    pressEscape({ isComposing: true });

    expect(isClosed()).toBe(true);
  });
});
