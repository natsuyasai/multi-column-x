// @vitest-environment-options { "url": "https://x.com/home" }
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./compose_dom";
import {
  element,
  legacyComposer,
  mountHome,
  newComposerForm,
  q,
  SCREENS,
  stubShown,
  type Screen,
} from "./compose_test_dom";

const hub = () => window.__mcxComposeDom!;

interface FieldState {
  text?: string;
  enabled?: boolean;
}

// インラインの投稿欄だけを持つ画面
function mountInline(screen: Screen, state: FieldState = {}): void {
  const body =
    screen === "新しい画面"
      ? newComposerForm(state)
      : `<div>${legacyComposer(state)}</div>`;
  document.body.innerHTML = `<main>${body}</main>`;
}

// 投稿用のダイアログ。fields の順に欄を並べ、投稿ボタンは最後の欄にだけ付く
function mountDialog(screen: Screen, fields: FieldState[]): void {
  const last = fields.length - 1;
  const inner = fields
    .map((state, i) => {
      if (screen === "新しい画面") {
        return i === last
          ? newComposerForm(state)
          : `<form><textarea>${state.text ?? ""}</textarea></form>`;
      }
      return i === last
        ? legacyComposer({ ...state, submit: "tweetButton" }).replaceAll(
            "tweetTextarea_0",
            `tweetTextarea_${i}`,
          )
        : `<div data-testid="tweetTextarea_${i}" role="textbox">${state.text ?? ""}</div>`;
    })
    .join("");
  document.body.appendChild(
    element(`<div id="layers"><div role="dialog">${inner}</div></div>`),
  );
}

// main の中のページとして開いた連続投稿。投稿ボタンは最後の欄にだけ付く
function mountThreadPage(screen: Screen, first: string, second: string): void {
  const fields =
    screen === "新しい画面"
      ? `<form><textarea>${first}</textarea></form>${newComposerForm({ text: second })}`
      : `<div data-testid="tweetTextarea_0" role="textbox">${first}</div>
        ${legacyComposer({ text: second, submit: "tweetButton" }).replaceAll("tweetTextarea_0", "tweetTextarea_1")}`;
  document.body.innerHTML = `<main>${fields}</main>`;
}

beforeEach(() => {
  document.body.innerHTML = "";
  stubShown();
});

afterEach(() => {
  history.pushState(null, "", "/home");
  vi.restoreAllMocks();
});

describe("compose_dom の投稿欄のページ判定", () => {
  it.each([
    ["/home", true],
    ["/compose", true],
    ["/compose/post", true],
    ["/compose/post/schedule", true],
    ["/i/foundmedia", true],
    ["/i/foundmedia/search", true],
    ["/i/foundmediax", false],
    ["/homes", false],
    ["/composer", false],
    ["/user/status/1", false],
    ["/", false],
  ])("%s は投稿欄のページかが %s になる", (path, expected) => {
    expect(hub().isComposerPath(path)).toBe(expected);
  });
});

describe.each(SCREENS)("compose_dom（%s）", (screen) => {
  it("本文が空で投稿ボタンが押せないと empty になる", () => {
    mountInline(screen);

    expect(hub().composerState()).toBe("empty");
  });

  it("本文があると filled になる", () => {
    mountInline(screen);
    const field = hub().inlineTextarea()!;
    if (field instanceof HTMLTextAreaElement) field.value = " ";
    else field.textContent = " ";

    expect(hub().composerState()).toBe("filled");
  });

  it("画像だけで本文が空でも投稿ボタンが押せれば filled になる", () => {
    mountInline(screen, { enabled: true });

    expect(hub().composerState()).toBe("filled");
  });

  it("投稿ボタンが無いと unknown になる", () => {
    mountInline(screen);
    q(".submit, [data-testid=tweetButtonInline]").remove();

    expect(hub().composerState()).toBe("unknown");
  });

  it("投稿欄が無いと unknown になる", () => {
    document.body.innerHTML = "<main></main>";

    expect(hub().composerState()).toBe("unknown");
  });

  it("投稿欄のページでないと unknown になる", () => {
    mountInline(screen);
    history.pushState(null, "", "/user/status/1");

    expect(hub().composerState()).toBe("unknown");
  });

  it("ダイアログに本文があれば裏の投稿欄が空でも filled になる", () => {
    mountInline(screen);
    mountDialog(screen, [{ text: "下書き", enabled: true }]);

    expect(hub().composerState()).toBe("filled");
  });

  it("ダイアログの欄がすべて空なら empty になる", () => {
    mountInline(screen, { text: "裏の本文", enabled: true });
    mountDialog(screen, [{}, {}]);

    expect(hub().composerState()).toBe("empty");
  });

  it("連続投稿で 2 件目だけに本文があると filled になる", () => {
    mountDialog(screen, [{}, { text: "2 件目" }]);

    expect(hub().composerState()).toBe("filled");
  });

  it.each([
    ["1 件目だけ", "1 件目", ""],
    ["2 件目だけ", "", "2 件目"],
  ])(
    "ページとして開いた連続投稿で%sに本文があると filled になる",
    (_, first, second) => {
      history.pushState(null, "", "/compose/post");
      mountThreadPage(screen, first, second);

      expect(hub().composerState()).toBe("filled");
    },
  );

  it("ページとして開いた連続投稿の欄がすべて空なら empty になる", () => {
    history.pushState(null, "", "/compose/post");
    mountThreadPage(screen, "", "");

    expect(hub().composerState()).toBe("empty");
  });

  it("ホーム画面の投稿欄をインラインの投稿欄として特定する", () => {
    mountHome(screen);

    expect(hub().inlineTextarea()).toBe(
      q('main textarea, main [data-testid="tweetTextarea_0"]'),
    );
    expect(hub().dialogComposer()).toBeNull();
  });

  it("表示されていない投稿欄はインラインの投稿欄にしない", () => {
    mountInline(screen);
    vi.restoreAllMocks();
    stubShown(() => [q("main")]);

    expect(hub().inlineTextarea()).toBeNull();
  });

  it("ダイアログの中の投稿欄はインラインの投稿欄にせずダイアログとして特定する", () => {
    document.body.innerHTML = "<main></main>";
    mountDialog(screen, [{}]);
    q("main").appendChild(q("#layers"));

    expect(hub().inlineTextarea()).toBeNull();
    expect(hub().dialogComposer()).toBe(q('[role="dialog"]'));
  });

  it("投稿欄の無いダイアログは投稿欄のダイアログにしない", () => {
    document.body.innerHTML = '<div role="dialog"><button></button></div>';

    expect(hub().dialogComposer()).toBeNull();
  });
});

describe("compose_dom の付属の画面の判定", () => {
  it.each([
    ['<div role="dialog"></div>'],
    ['<div role="alertdialog"></div>'],
    ['<div role="listbox"></div>'],
    ['<div role="menu"></div>'],
    ['<main><div role="dialog" aria-modal="true"></div></main>'],
    ['<main><div role="listbox"></div></main>'],
  ])("%s が表示されていれば開いていると判定する", (markup) => {
    document.body.innerHTML = markup;

    expect(hub().hasOpenLayer()).toBe(true);
  });

  it.each([
    ["<main></main>"],
    ['<main><div role="menu"></div></main>'],
    ['<section aria-live="polite"><div role="menu"></div></section>'],
    ['<div data-testid="toast"><div role="menu"></div></div>'],
    ['<div role="alert"><div role="dialog"></div></div>'],
    ['<div id="tv-popup-toolbar"><div role="listbox"></div></div>'],
    ['<div data-testid="DMDrawer"><div role="dialog"></div></div>'],
    ['<div data-testid="GrokDrawer"><div role="menu"></div></div>'],
  ])("%s は開いていると判定しない", (markup) => {
    document.body.innerHTML = markup;

    expect(hub().hasOpenLayer()).toBe(false);
  });

  it.each(["/compose/post", "/compose/post/schedule", "/i/foundmedia/search"])(
    "ページとして開いた付属の画面は開いていると判定する（%s）",
    (path) => {
      history.pushState(null, "", path);
      document.body.innerHTML = "<main></main>";

      expect(hub().hasOpenLayer()).toBe(true);
    },
  );

  it("投稿欄以外のページは付属の画面と判定しない", () => {
    history.pushState(null, "", "/user/status/1");
    document.body.innerHTML = "<main></main>";

    expect(hub().hasOpenLayer()).toBe(false);
  });

  it("main の中の表示されていない候補は開いていると判定しない", () => {
    document.body.innerHTML = '<main><div role="listbox"></div></main>';
    vi.restoreAllMocks();
    stubShown(() => [q('[role="listbox"]')]);

    expect(hub().hasOpenLayer()).toBe(false);
  });

  it("表示されていないダイアログは開いていると判定しない", () => {
    document.body.innerHTML = '<div role="dialog"></div>';
    vi.restoreAllMocks();
    stubShown(() => [q('[role="dialog"]')]);

    expect(hub().hasOpenLayer()).toBe(false);
  });
});
