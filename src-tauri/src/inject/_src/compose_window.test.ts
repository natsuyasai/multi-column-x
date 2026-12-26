// @vitest-environment-options { "url": "https://x.com/home" }
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./i18n";
import "./dom_observer";
import "./compose_dom";
import { element, q, trackObservers } from "./compose_test_dom";

const BUTTON = "#tv-compose-back-button";

async function openWindow(mode: "window" | "column" = "window"): Promise<void> {
  window.__mcxComposeMode = mode;
  vi.resetModules();
  await import("./compose_window");
}

async function moveTo(path: string): Promise<void> {
  history.pushState(null, "", path);
  // X はページを移ると中身を描き直す
  document.body.appendChild(element("<div></div>"));
}

function isButtonShown(): boolean {
  return getComputedStyle(q(BUTTON)).display !== "none";
}

let disconnectObservers: () => void;

beforeEach(() => {
  disconnectObservers = trackObservers();
  document.body.innerHTML = '<div id="tv-popup-toolbar"></div>';
});

afterEach(() => {
  disconnectObservers();
  history.pushState(null, "", "/home");
});

describe("投稿欄に戻るボタン", () => {
  it.each([
    "/home",
    "/compose/post",
    "/compose/post/schedule",
    "/i/foundmedia/search",
  ])("投稿欄のページでは戻るボタンが表示されない（%s）", async (path) => {
    history.pushState(null, "", path);

    await openWindow();

    expect(isButtonShown()).toBe(false);
  });

  it("投稿欄以外のページへ移るとそのまま表示され戻るボタンが出る", async () => {
    await openWindow();

    await moveTo("/user/status/1");

    await vi.waitFor(() => expect(isButtonShown()).toBe(true));
    expect(q(BUTTON).textContent).toBe("投稿欄に戻る");
    expect(q(BUTTON).parentElement).toBe(q("#tv-popup-toolbar"));
  });

  it("投稿欄のページへ戻ると戻るボタンが消える", async () => {
    history.pushState(null, "", "/user/status/1");
    await openWindow();

    await moveTo("/home");

    await vi.waitFor(() => expect(isButtonShown()).toBe(false));
  });

  it("投稿欄に戻るボタンを押すと X のホーム画面へ移る", async () => {
    history.pushState(null, "", "/user/status/1");
    await openWindow();
    const navigate = vi.fn();
    window.__multiColumnX.navigateComposeWindow = navigate;

    q(BUTTON).click();

    expect(navigate).toHaveBeenCalledExactlyOnceWith("https://x.com/home");
  });

  it("投稿カラムには戻るボタンを足さない", async () => {
    await openWindow("column");

    expect(document.querySelector(BUTTON)).toBeNull();
  });
});
