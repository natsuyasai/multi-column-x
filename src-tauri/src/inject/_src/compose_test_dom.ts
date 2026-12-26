// compose_dom / compose_spotlight のテストが共有する合成 DOM（テスト専用。inject エントリではない）。
// X の実画面で観測した構造を再現する。本文はダミー。
import { vi } from "vitest";
import { buildAppFrame, type AppFrameOptions } from "./x_dom_test_dom";

export type Screen = "新しい画面" | "以前の画面";
export const SCREENS: Screen[] = ["新しい画面", "以前の画面"];

export function element(markup: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = markup.trim();
  return template.content.firstElementChild as HTMLElement;
}

export function q<T extends Element = HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/** 表示判定（getClientRects）を、hidden に含まれる要素とその子孫だけ非表示にするスタブにする。 */
export function stubShown(hidden: () => Element[] = () => []): void {
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (
    this: Element,
  ) {
    const isHidden = hidden().some((el) => el.contains(this));
    return (isHidden ? [] : [{}]) as unknown as DOMRectList;
  });
}

/** 新 DOM の投稿欄の中身（本文欄・アイコンのボタン・文字だけの投稿ボタン）。 */
export function newComposerForm(
  options: { text?: string; enabled?: boolean } = {},
): string {
  return `<form><textarea>${options.text ?? ""}</textarea>
    <button type="button" aria-label="画像"><svg></svg></button>
    <button type="button" class="submit" ${options.enabled ? "" : "disabled"}>ポストする</button></form>`;
}

/** 旧 DOM の投稿欄。操作列は X と同じく nav。 */
export function legacyComposer(
  options: { text?: string; enabled?: boolean; submit?: string } = {},
): string {
  return `<div data-testid="tweetTextarea_0_label"><div>いまどうしてる?</div>
      <div data-testid="tweetTextarea_0" role="textbox">${options.text ?? ""}</div></div>
    <nav role="navigation" class="toolbar"><button type="button"></button></nav>
    <button type="button" data-testid="${options.submit ?? "tweetButtonInline"}" ${options.enabled ? "" : 'aria-disabled="true"'}>ポストする</button>`;
}

function mountNewHome(options: AppFrameOptions): void {
  const frame = buildAppFrame({
    leftColumn: true,
    inlineComposer: true,
    aside: true,
    bottomBranch: true,
    ...options,
  });
  document.body.appendChild(frame);
  const form = frame.querySelector("main form")!;
  form.replaceWith(element(newComposerForm()));
}

function mountLegacyHome(): void {
  document.body.appendChild(
    element(`<div id="react-root"><div>
      <div id="layers"></div>
      <div>
        <header role="banner"><nav role="navigation"><a href="/home"></a></nav></header>
        <main role="main"><div>
          <div data-testid="primaryColumn"><div>
            <div class="head"><div role="tablist"></div></div>
            <div class="composer"><div>${legacyComposer()}</div></div>
            <section><div data-testid="cellInnerDiv">tweet</div></section>
          </div></div>
          <div data-testid="sidebarColumn">trend</div>
        </div></main>
      </div>
    </div></div>`),
  );
}

/** ホーム画面（投稿欄・タイムライン・メニュー・サイドバー）と下部バーを body に置く。 */
export function mountHome(screen: Screen): void {
  if (screen === "新しい画面") mountNewHome({});
  else mountLegacyHome();
  document.body.appendChild(element('<div id="tv-popup-toolbar">bar</div>'));
}

export function timeline(screen: Screen): Element {
  return screen === "新しい画面"
    ? q("main section")
    : q('[data-testid="primaryColumn"] section');
}

export function composerOf(screen: Screen): Element {
  return screen === "新しい画面"
    ? q("main form")
    : q('[data-testid="tweetTextarea_0"]');
}

/**
 * 以後に作る MutationObserver を記録し、まとめて解除する関数を返す。
 * 下部バーを付け直す監視が残ると、後のテストに古い下部バーが現れるため使う。
 */
export function trackObservers(): () => void {
  const created = new Set<MutationObserver>();
  class TrackingMutationObserver extends MutationObserver {
    constructor(callback: MutationCallback) {
      super(callback);
      created.add(this);
    }
  }
  vi.stubGlobal("MutationObserver", TrackingMutationObserver);
  return () => {
    created.forEach((observer) => observer.disconnect());
    vi.unstubAllGlobals();
  };
}
