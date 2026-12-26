// @vitest-environment-options { "url": "https://x.com/home" }
// X がページ全体を作り直して下部バーを消しても、投稿ウィンドウに下部バーが残ることを検証する。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./i18n";
import "./dom_observer";
import "./compose_dom";
import { q, trackObservers } from "./compose_test_dom";

const TOOLBAR = "#tv-popup-toolbar";
const PIN = "#tv-compose-pin-button";
const BACK = "#tv-compose-back-button";

const invoke =
  vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();

let toolbar: HTMLElement;
let disconnectObservers: () => void;

async function openWindow(mode?: "window" | "column"): Promise<void> {
  window.__mcxComposeMode = mode;
  vi.resetModules();
  await import("./compose_window");
  await settle();
}

/** MutationObserver の通知と非同期の応答が反映されるまで待つ */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** X がページ全体を作り直すときのように、body の中身を全部消して別の内容を入れる */
async function rebuildBodyContents(): Promise<void> {
  document.body.replaceChildren();
  await settle();
  document.body.appendChild(document.createElement("main"));
  await settle();
}

async function replaceBody(): Promise<void> {
  const body = document.createElement("body");
  body.appendChild(document.createElement("main"));
  document.body = body;
  await settle();
}

async function moveTo(path: string): Promise<void> {
  history.pushState(null, "", path);
  document.body.appendChild(document.createElement("div"));
  await settle();
}

beforeEach(() => {
  disconnectObservers = trackObservers();
  document.body.innerHTML = '<div id="tv-popup-toolbar"></div>';
  toolbar = q(TOOLBAR);
  invoke
    .mockReset()
    .mockImplementation((cmd) =>
      Promise.resolve(cmd === "get_compose_keep_open" ? true : undefined),
    );
  window.__TAURI__ = { core: { invoke } };
  window.__mcxI18n?.setLang("ja");
});

afterEach(() => {
  disconnectObservers();
  window.__TAURI__ = undefined;
  history.pushState(null, "", "/home");
});

describe("投稿ウィンドウの下部バーの付け直し", () => {
  it("X がページ全体を作り直しても下部バーが残る（body の中身が全部消えた後）", async () => {
    await openWindow("window");

    await rebuildBodyContents();

    expect(toolbar.parentElement).toBe(document.body);
    expect(document.querySelectorAll(TOOLBAR)).toHaveLength(1);
  });

  it("body の要素が差し替わっても下部バーが残る", async () => {
    await openWindow("window");

    await replaceBody();

    expect(toolbar.parentElement).toBe(document.body);
  });

  it("差し替わった body の中身がさらに作り直されても下部バーが残る", async () => {
    await openWindow("window");
    await replaceBody();

    await rebuildBodyContents();

    expect(toolbar.parentElement).toBe(document.body);
  });

  it("付け直した後もピンの表示と操作が続く", async () => {
    await openWindow("window");

    await replaceBody();
    q(PIN).click();
    await settle();

    expect(q(PIN).getAttribute("aria-pressed")).toBe("false");
    expect(invoke).toHaveBeenCalledWith("set_compose_keep_open", {
      enabled: false,
    });
  });

  it.each([
    ["body の中身が消えた後", rebuildBodyContents],
    ["body が差し替わった後", replaceBody],
  ])(
    "付け直した後に投稿欄以外のページなら「投稿欄に戻る」が見える（%s）",
    async (_, rebuild) => {
      await openWindow("window");

      await rebuild();
      await moveTo("/");

      expect(toolbar.parentElement).toBe(document.body);
      expect(q(BACK).style.display).toBe("");
    },
  );

  it("下部バーが残っている間の DOM の変化では付け直さない", async () => {
    await openWindow("window");
    const later = document.createElement("div");

    document.body.appendChild(later);
    await settle();

    expect(document.body.lastElementChild).toBe(later);
  });

  it.each([
    ["通常のポップアップ", undefined],
    ["投稿カラム", "column" as const],
  ])("%sでは付け直さない", async (_, mode) => {
    await openWindow(mode);

    await rebuildBodyContents();
    await replaceBody();

    expect(toolbar.isConnected).toBe(false);
  });
});
