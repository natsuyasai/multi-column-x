// 待ち時間中のスピナーの位置決めと表示の出し入れを検証する。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  MCX_PREVIEW_SPINNER_ID,
  MCX_PREVIEW_SPINNER_STYLE_ID,
  mcxPreviewCreateSpinner,
  mcxPreviewSpinnerPosition,
} from "./media_preview_spinner";

const VIEWPORT = { width: 1000, height: 800 };

describe("inject/media_preview_spinner", () => {
  describe("mcxPreviewSpinnerPosition", () => {
    it("カーソルの右へ16px・下へ16pxの位置にスピナーの左上角を置く", () => {
      expect(mcxPreviewSpinnerPosition({ x: 150, y: 170 }, VIEWPORT)).toEqual({
        left: 166,
        top: 186,
      });
    });

    it("画面の右端に近いときは、右端に収まる位置にする", () => {
      expect(mcxPreviewSpinnerPosition({ x: 995, y: 100 }, VIEWPORT)).toEqual({
        left: 980,
        top: 116,
      });
    });

    it("画面の下端に近いときは、下端に収まる位置にする", () => {
      expect(mcxPreviewSpinnerPosition({ x: 100, y: 795 }, VIEWPORT)).toEqual({
        left: 116,
        top: 780,
      });
    });

    it("右下の隅でも、画面内に全体が収まる", () => {
      expect(mcxPreviewSpinnerPosition({ x: 999, y: 799 }, VIEWPORT)).toEqual({
        left: 980,
        top: 780,
      });
    });

    it("ちょうど収まる位置ではずらさない", () => {
      expect(mcxPreviewSpinnerPosition({ x: 964, y: 764 }, VIEWPORT)).toEqual({
        left: 980,
        top: 780,
      });
    });

    it("画面が小さくて収まらないときも、負の位置にしない", () => {
      expect(
        mcxPreviewSpinnerPosition({ x: 0, y: 0 }, { width: 10, height: 10 }),
      ).toEqual({ left: 0, top: 0 });
    });
  });

  describe("mcxPreviewCreateSpinner", () => {
    beforeEach(() => {
      document.head.innerHTML = "";
      document.body.innerHTML = "";
    });

    afterEach(() => {
      document.getElementById(MCX_PREVIEW_SPINNER_ID)?.remove();
      document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)?.remove();
    });

    function spinnerElement(): HTMLElement | null {
      return document.getElementById(MCX_PREVIEW_SPINNER_ID);
    }

    function isShown(): boolean {
      const element = spinnerElement();
      return element !== null && element.style.display !== "none";
    }

    it("表示するまでは何も作らない", () => {
      mcxPreviewCreateSpinner();

      expect(spinnerElement()).toBeNull();
      expect(document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)).toBeNull();
    });

    it("表示すると、カーソルの右下に置いた20px角のスピナーが出る", () => {
      const spinner = mcxPreviewCreateSpinner();

      spinner.show(150, 150);

      expect(isShown()).toBe(true);
      expect(spinnerElement()?.style.left).toBe("166px");
      expect(spinnerElement()?.style.top).toBe("166px");
      expect(spinnerElement()?.style.transform).toBe("");
      expect(
        document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)?.textContent,
      ).toContain("width: 20px; height: 20px");
    });

    it("画面の端ではスピナーが画面内に収まる位置に出る", () => {
      const spinner = mcxPreviewCreateSpinner();

      spinner.show(window.innerWidth - 2, window.innerHeight - 2);

      expect(spinnerElement()?.style.left).toBe(`${window.innerWidth - 20}px`);
      expect(spinnerElement()?.style.top).toBe(`${window.innerHeight - 20}px`);
    });

    it("カーソルを動かすと left と top が変わり、transform は空のままである", () => {
      const spinner = mcxPreviewCreateSpinner();
      spinner.show(150, 150);
      spinner.show(300, 400);

      expect(spinnerElement()?.style.left).toBe("316px");
      expect(spinnerElement()?.style.top).toBe("416px");
      expect(spinnerElement()?.style.transform).toBe("");
    });

    // jsdom は keyframes を計算しないため、CSS テキストを文字列で検査する
    it("回転は個別プロパティ rotate で行い、CSS に transform と translate を使わない", () => {
      mcxPreviewCreateSpinner().show(150, 150);
      const css =
        document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)?.textContent ??
        "";
      const keyframes =
        css.match(/@keyframes[^{]+\{[\s\S]*?\}\s*\}/)?.[0] ?? "";
      const idRule =
        css.match(
          new RegExp(`#${MCX_PREVIEW_SPINNER_ID}\\s*\\{[^}]*\\}`),
        )?.[0] ?? "";

      expect(keyframes).toMatch(/rotate:/);
      expect(css).not.toMatch(/transform/);
      expect(css).not.toMatch(/translate/);
      expect(idRule).not.toMatch(/transform|translate/);
    });

    it("消すと同期で見えなくなる", () => {
      const spinner = mcxPreviewCreateSpinner();
      spinner.show(150, 150);

      spinner.hide();

      expect(isShown()).toBe(false);
    });

    it("何も表示していないときに消しても何も起きない", () => {
      expect(() => mcxPreviewCreateSpinner().hide()).not.toThrow();
    });

    it("表示中にもう一度表示すると、同じ要素のまま位置だけ移る", () => {
      const spinner = mcxPreviewCreateSpinner();
      spinner.show(150, 150);
      const first = spinnerElement();
      const observer = new MutationObserver(() => {});
      observer.observe(first as Element, {
        attributes: true,
        attributeOldValue: true,
      });

      spinner.show(300, 400);
      const records = observer.takeRecords();
      observer.disconnect();

      expect(spinnerElement()).toBe(first);
      expect(first?.style.left).toBe("316px");
      expect(first?.style.top).toBe("416px");
      expect(records.some((r) => r.oldValue?.includes("display: none"))).toBe(
        false,
      );
      expect(isShown()).toBe(true);
    });

    it("消してから表示し直しても要素は1つのままである", () => {
      const spinner = mcxPreviewCreateSpinner();

      for (let i = 0; i < 3; i++) {
        spinner.show(100 + i, 100);
        spinner.hide();
      }
      spinner.show(10, 10);

      expect(
        document.querySelectorAll(`#${MCX_PREVIEW_SPINNER_ID}`),
      ).toHaveLength(1);
      expect(
        document.querySelectorAll(`#${MCX_PREVIEW_SPINNER_STYLE_ID}`),
      ).toHaveLength(1);
      expect(isShown()).toBe(true);
    });

    it("後始末すると、要素とスタイルが取り除かれる", () => {
      const spinner = mcxPreviewCreateSpinner();
      spinner.show(150, 150);

      spinner.dispose();

      expect(spinnerElement()).toBeNull();
      expect(document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)).toBeNull();
    });

    it("スピナーは操作を受けず、ページの最前面に固定される", () => {
      mcxPreviewCreateSpinner().show(150, 150);
      const css = document.getElementById(
        MCX_PREVIEW_SPINNER_STYLE_ID,
      )?.textContent;

      expect(css).toContain("position: fixed");
      expect(css).toContain("pointer-events: none");
      expect(css).toContain("z-index: 2147483647");
      expect(spinnerElement()?.getAttribute("aria-hidden")).toBe("true");
    });

    it("視覚効果を減らす設定では回転させない", () => {
      mcxPreviewCreateSpinner().show(150, 150);
      const css =
        document.getElementById(MCX_PREVIEW_SPINNER_STYLE_ID)?.textContent ??
        "";

      expect(css).toMatch(
        /@media \(prefers-reduced-motion: reduce\) \{[^}]*animation: none/,
      );
    });
  });
});
