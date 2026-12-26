// @vitest-environment-options { "url": "https://example.com/home" }
// 投稿ウィンドウが X 以外のサイトを表示している状態を検証する。
import { describe, it, expect } from "vitest";
import "./i18n";
import "./compose_dom";

describe("投稿欄に戻るボタン（X 以外のサイト）", () => {
  it("投稿欄と同じパスでも X 以外のサイトでは戻るボタンが出る", async () => {
    document.body.innerHTML = '<div id="tv-popup-toolbar"></div>';
    window.__mcxComposeMode = "window";

    await import("./compose_window");

    const button = document.getElementById("tv-compose-back-button")!;
    expect(button.style.display).toBe("");
  });
});
