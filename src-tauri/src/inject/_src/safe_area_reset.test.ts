// safe_area_reset.ts は IIFE のため import 時に実行される。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STYLE_ID = "multi-column-x-safe-area-reset-style";
const VARIABLES = [
  "--safe-area-top",
  "--safe-area-right",
  "--safe-area-bottom",
  "--safe-area-left",
];

let notifyDomChange: () => void;

async function importOn(hostname: string): Promise<void> {
  vi.stubGlobal("location", { hostname });
  vi.resetModules();
  await import("./safe_area_reset");
}

function styles(): NodeListOf<Element> {
  return document.querySelectorAll(`#${STYLE_ID}`);
}

describe("inject/safe_area_reset", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    notifyDomChange = () => {};
    window.__mcxDomObserver = {
      subscribe: (callback: () => void) => {
        notifyDomChange = callback;
        return () => {};
      },
    } as typeof window.__mcxDomObserver;
  });

  afterEach(() => {
    delete (window as { __mcxDomObserver?: unknown }).__mcxDomObserver;
    vi.unstubAllGlobals();
  });

  it.each(["x.com", "mobile.twitter.com"])(
    "X のページ（%s）では安全領域の4変数を0pxに上書きする",
    async (hostname) => {
      await importOn(hostname);

      expect(styles()).toHaveLength(1);
      for (const name of VARIABLES) {
        expect(styles()[0].textContent).toContain(`${name}:0px !important`);
      }
    },
  );

  it.each(["example.com", "notx.com", "x.com.evil.example"])(
    "X 以外のページ（%s）には何も足さない",
    async (hostname) => {
      await importOn(hostname);
      notifyDomChange();

      expect(styles()).toHaveLength(0);
    },
  );

  it("ページの内容が変化してもstyleは重複しない", async () => {
    await importOn("x.com");

    notifyDomChange();

    expect(styles()).toHaveLength(1);
  });

  it("X がページを作り直してstyleが消えたら、入れ直す", async () => {
    await importOn("x.com");
    document.head.innerHTML = "";

    notifyDomChange();

    expect(styles()).toHaveLength(1);
  });

  it("共有の監視が無くても上書きする", async () => {
    delete (window as { __mcxDomObserver?: unknown }).__mcxDomObserver;

    await importOn("x.com");

    expect(styles()).toHaveLength(1);
  });
});
