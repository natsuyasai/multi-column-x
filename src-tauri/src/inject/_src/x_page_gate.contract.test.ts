// mod.rs が組み立てる「X のページでだけ動かす」判定と、それ以外のページ用の断片を、
// mod.rs のソースから取り出して実行し、挙動を確かめる。
import { afterEach, describe, expect, it, vi } from "vitest";
import modRs from "../mod.rs?raw";

function extract(pattern: RegExp): string {
  const found = pattern.exec(modRs)?.[1];
  if (found === undefined) throw new Error(`not found in mod.rs: ${pattern}`);
  return found;
}

const IS_X_PAGE = extract(/const IS_X_PAGE: &str =\s*r#"(.+?)"#;/);

function isXPage(url: string): boolean {
  return new Function("location", `return (${IS_X_PAGE});`)(new URL(url));
}

describe("起動スクリプトのページの判定", () => {
  it.each([
    "https://x.com/home",
    "https://pro.x.com/",
    "https://twitter.com/home",
    "https://mobile.twitter.com/",
  ])("X のページと判定する: %s", (url) => {
    expect(isXPage(url)).toBe(true);
  });

  it.each([
    "https://example.com/",
    "https://notx.com/",
    "https://x.com.example.com/",
    "https://xxcom/",
    "https://example.com/?u=https://x.com/",
    "https://x.com@example.com/",
    "http://x.com/home",
    "about:blank",
  ])("X のページと判定しない: %s", (url) => {
    expect(isXPage(url)).toBe(false);
  });
});

describe("X 以外のページ用の断片", () => {
  // Rust の format! の文字列なので、波括弧・引用符のエスケープと名前付き引数を戻す
  function fragment(pattern: RegExp): string {
    return extract(pattern)
      .replaceAll("{config}", "__multiColumnXConfig")
      .replaceAll("{api}", "__multiColumnX")
      .replaceAll("{{", "{")
      .replaceAll("}}", "}")
      .replaceAll('\\"', '"');
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ページが設定の変数を用意しても、NG ワードを受け取れない", () => {
    const page: Record<string, unknown> = {};
    new Function(
      "window",
      fragment(/"(Object\.defineProperty\(window,.+?\);)\\n/),
    )(page);

    expect(() => {
      "use strict";
      page.__multiColumnXConfig = {};
    }).toThrow(TypeError);
    expect(() =>
      Object.defineProperty(page, "__multiColumnXConfig", { value: {} }),
    ).toThrow(TypeError);
    expect(page.__multiColumnXConfig).toBeUndefined();
  });

  it("自動の更新ではスクロールせず、手動の更新では先頭へ戻す", () => {
    const scrollTo = vi.fn();
    const page = {
      scrollTo,
      __multiColumnX: {} as { triggerReload: (toTop?: boolean) => void },
    };
    new Function(
      "window",
      fragment(/(window\.\{api\}\.triggerReload=.+?\}\};)/),
    )(page);

    page.__multiColumnX.triggerReload();
    expect(scrollTo).not.toHaveBeenCalled();
    page.__multiColumnX.triggerReload(true);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });
});
