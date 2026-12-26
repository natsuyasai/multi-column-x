// header_customizer.ts は IIFE のため import 時に実行され、
// window.__multiColumnXConfig の hideHeaderEnabled/hideTweetInputEnabled に応じて
// HeaderCustomizer を初回マウントするかどうかを決める。
// 公開 API が無いため、テストは「import した結果の副作用」として検証する
// （mobile_area_hide.test.ts / compose_only.test.ts と同様のパターン）。
import { describe, it, expect, beforeEach } from "vitest";
import { act } from "@testing-library/react";
// 画面文言の共有ハブ（window.__mcxI18n）を読み込む（日本語固定の既定言語で従来の文言を検証する）
import "./i18n";
// 新旧 DOM の要素特定の共有ハブ（window.__mcxXDom）
import "./x_dom";
import { buildHomeWide } from "./x_dom_test_dom";

function setConfig(config: Partial<MultiColumnXConfig>): void {
  window.__multiColumnXConfig = config as MultiColumnXConfig;
}

async function importHeaderCustomizer(): Promise<void> {
  vi.resetModules();
  await act(async () => {
    await import("./header_customizer");
  });
}

describe("inject/header_customizer の新 DOM での画面遷移", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete window.__multiColumnXConfig;
  });

  it("ホーム以外へ SPA 遷移すると投稿欄の印が外れ、ホームへ戻ると付く", async () => {
    window.history.pushState({}, "", "/home");
    document.body.appendChild(buildHomeWide());
    const composer = document.querySelector("main form")!.parentElement!;
    setConfig({ hideHeaderEnabled: false, hideTweetInputEnabled: true });
    await importHeaderCustomizer();
    expect(composer.hasAttribute("data-mcx-hide-tweet-input")).toBe(true);

    window.history.pushState({}, "", "/messages/1");
    document.body.appendChild(document.createElement("span"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(composer.hasAttribute("data-mcx-hide-tweet-input")).toBe(false);

    window.history.pushState({}, "", "/home");
    document.body.appendChild(document.createElement("span"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(composer.hasAttribute("data-mcx-hide-tweet-input")).toBe(true);
    window.history.pushState({}, "", "/");
  });
});
