// emoji_font_fix.ts は IIFE のため import 時に実行される。
// vi.resetModules で再 import して検証する（hide_grok_button.test.ts と同じ理由）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const STYLE_ID = "multi-column-x-emoji-font-fix";

async function importEmojiFontFix(): Promise<void> {
  vi.resetModules();
  await import("./emoji_font_fix");
}

function ensureHead(): void {
  if (!document.head) {
    document.documentElement.insertBefore(
      document.createElement("head"),
      document.body,
    );
  }
}

describe("inject/emoji_font_fix", () => {
  const observers: MutationObserver[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "MutationObserver",
      class extends MutationObserver {
        constructor(callback: MutationCallback) {
          super(callback);
          observers.push(this);
        }
      },
    );
    ensureHead();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  // 監視とタイマーを残すと、テスト環境の破棄後に document を触って実行全体が失敗扱いになる
  afterEach(() => {
    observers.splice(0).forEach((observer) => observer.disconnect());
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("起動したページに絵文字フォントの対象からascii範囲を外すstyleが1つだけ入る", async () => {
    await importEmojiFontFix();
    await importEmojiFontFix();

    const styles = document.head.querySelectorAll(`style#${STYLE_ID}`);
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain("unicode-range");
    expect(styles[0].textContent).toContain("Noto Color Emoji");
  });

  it("headがまだ無いページでもhead生成後にstyleが入る", async () => {
    document.head.remove();
    expect(document.head).toBeNull();

    await importEmojiFontFix();
    expect(document.getElementById(STYLE_ID)).toBeNull();

    ensureHead();
    await vi.waitFor(() => {
      expect(document.head.querySelector(`#${STYLE_ID}`)).not.toBeNull();
    });
  });

  it("xの画面更新でstyleが消えてもいれ直される", async () => {
    await importEmojiFontFix();
    const style = document.getElementById(STYLE_ID);
    expect(style).not.toBeNull();

    style?.remove();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(100);

    expect(document.getElementById(STYLE_ID)).not.toBeNull();
  });
});
