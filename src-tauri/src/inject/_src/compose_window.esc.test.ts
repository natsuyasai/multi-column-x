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

function isClosed(): boolean {
  return invoke.mock.calls.some(([cmd]) => cmd === "close_popup_window");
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
  window.__mcxComposeEscBlocked = undefined;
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

describe("通常のポップアップの Esc の動きは変わらない", () => {
  it("画面が開いていても変換中でも閉じる", async () => {
    await openPopup({ escClose: true, composeWindow: false });
    document.body.appendChild(element('<div role="dialog">emoji</div>'));

    pressEscape({ isComposing: true });

    expect(isClosed()).toBe(true);
  });
});
