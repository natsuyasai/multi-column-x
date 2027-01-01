// skeleton_shimmer_stop.ts は IIFE のため import 時に実行される。
// vi.resetModules で再 import して検証する（emoji_font_fix.test.ts と同じ理由）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const STYLE_ID = "multi-column-x-skeleton-shimmer-stop";

async function importShimmerStop(): Promise<void> {
  vi.resetModules();
  await import("./skeleton_shimmer_stop");
}

function ensureHead(): void {
  if (!document.head) {
    document.documentElement.insertBefore(
      document.createElement("head"),
      document.body,
    );
  }
}

function injectedCss(): string {
  return document.getElementById(STYLE_ID)?.textContent ?? "";
}

/** 注入された指定で、対象の要素の ::after（光の帯）が消えるか。jsdom は擬似要素の計算値を返さないためセレクタで判定する */
function isBandHidden(target: Element): boolean {
  const selectors = injectedCss().split("{")[0].split(",");
  return selectors.some((selector) =>
    target.matches(selector.replace(/::after$/, "")),
  );
}

// 実際の X のクラス名（2027-01 に実機で確認）
const IMAGE_CLASS =
  "x-avatar has-[img[data-loading]]:shadow-fg-alpha-08 motion-safe:has-[img[data-loading]]:x-skeleton-shimmer";

describe("inject/skeleton_shimmer_stop", () => {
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

  it.each([
    {
      name: "項目の仮表示の光の帯は表示されない",
      html: '<span class="bg-fg-alpha-08 block motion-safe:x-skeleton-shimmer h-4"></span>',
      hidden: true,
    },
    {
      name: "読み込み中の画像の光の帯は表示されない",
      html: '<div class="x-image-shimmer"><img data-loading=""></div>',
      hidden: true,
    },
    {
      name: "読み込み中のアイコンの光の帯は表示されない",
      html: `<div class="${IMAGE_CLASS}"><img data-loading=""></div>`,
      hidden: true,
    },
    {
      name: "読み込みが終わった画像の装飾は元のまま表示される",
      html: '<div class="x-image-shimmer"><img></div>',
      hidden: false,
    },
    {
      name: "読み込みが終わったアイコンの装飾は元のまま表示される",
      html: `<div class="${IMAGE_CLASS}"><img></div>`,
      hidden: false,
    },
    {
      name: "読み込み中を示す回転する印は元のまま動く",
      html: '<svg class="animate-spin" role="progressbar"></svg>',
      hidden: false,
    },
  ])("$name", async ({ html, hidden }) => {
    document.body.innerHTML = html;

    await importShimmerStop();

    expect(isBandHidden(document.body.firstElementChild as Element)).toBe(
      hidden,
    );
  });

  it("仮表示の灰色の枠は元のまま表示される", async () => {
    await importShimmerStop();

    // 枠は要素本体が描くため、指定が ::after だけを対象にし、消す以外の変更をしないことを確かめる
    const [selectorText, declarations] = injectedCss().split("{");
    for (const selector of selectorText.split(",")) {
      expect(selector).toMatch(/::after$/);
    }
    expect(declarations).toBe(
      "content:none!important;animation:none!important;}",
    );
  });

  // WebKit は content:none で描画を消しても、付いたままの無限アニメーションを動かし続けることがある（実機で確認）
  it("光の帯は見えなくなるだけでなくアニメーションも止まる", async () => {
    await importShimmerStop();

    expect(injectedCss()).toContain("content:none!important");
    expect(injectedCss()).toContain("animation:none!important");
  });

  it("光の帯を止める処理を2回実行しても指定は1つだけ入る", async () => {
    await importShimmerStop();
    await importShimmerStop();

    expect(document.head.querySelectorAll(`style#${STYLE_ID}`)).toHaveLength(1);
  });

  it("ページの準備前に実行しても準備後に指定が入る", async () => {
    document.head.remove();
    expect(document.head).toBeNull();

    await importShimmerStop();
    expect(document.getElementById(STYLE_ID)).toBeNull();

    ensureHead();
    await vi.waitFor(() => {
      expect(document.head.querySelector(`#${STYLE_ID}`)).not.toBeNull();
    });
  });

  it("画面更新で指定が取り除かれても1秒以内に入れ直される", async () => {
    await importShimmerStop();
    document.getElementById(STYLE_ID)?.remove();
    expect(document.getElementById(STYLE_ID)).toBeNull();

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);

    expect(document.getElementById(STYLE_ID)).not.toBeNull();
  });
});
