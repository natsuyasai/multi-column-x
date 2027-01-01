// @vitest-environment-options { "url": "https://x.com/home" }
//
// compose_spotlight.ts は読み込み時に実行されるため、モードを定義してから import し、
// window.__multiColumnX.applyComposeSpotlight を呼んで隠れる要素を検証する。
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import "./x_dom";
import "./compose_dom";
import {
  composerOf,
  element,
  legacyComposer,
  mountHome,
  newComposerForm,
  q,
  SCREENS,
  stubShown,
  timeline,
  trackObservers,
  type Screen,
} from "./compose_test_dom";
import { buildDock, buildHomeNarrow } from "./x_dom_test_dom";

const HIDDEN_ATTR = "data-mcx-compose-hidden";

function apply(): void {
  window.__multiColumnX.applyComposeSpotlight!();
}

/** 要素とその祖先のどれも隠されていないか */
function isVisible(el: Element): boolean {
  return el.closest(`[${HIDDEN_ATTR}]`) === null;
}

function setMode(mode: "column" | "window"): void {
  window.__mcxComposeMode = mode;
}

let disconnectObservers: () => void;

beforeAll(async () => {
  vi.useFakeTimers();
  disconnectObservers = trackObservers();
  setMode("column");
  await import("./compose_spotlight");
});

// 監視とタイマーを残すと、テスト環境の破棄後に window を触って実行全体が失敗扱いになる
afterAll(() => {
  disconnectObservers();
  vi.clearAllTimers();
  vi.useRealTimers();
});

beforeEach(() => {
  document.body.innerHTML = "";
  setMode("window");
  // jsdom はレイアウトを持たないため、既定ではすべて表示されている扱いにする
  stubShown();
});

afterEach(() => {
  history.pushState(null, "", "/home");
  vi.restoreAllMocks();
});

describe.each(SCREENS)("投稿欄だけの表示（%s）", (screen) => {
  it("投稿欄が見つかるとタイムラインとメニューが隠れ投稿欄と下部バーが残る", () => {
    mountHome(screen);

    apply();

    expect(isVisible(composerOf(screen))).toBe(true);
    expect(isVisible(q(".submit, [data-testid=tweetButtonInline]"))).toBe(true);
    expect(isVisible(q("#tv-popup-toolbar"))).toBe(true);
    expect(isVisible(timeline(screen))).toBe(false);
    expect(isVisible(q('a[href="/home"]'))).toBe(false);
    expect(isVisible(q('[role="tablist"]'))).toBe(false);
    expect(
      isVisible(
        q(screen === "新しい画面" ? "aside" : "[data-testid=sidebarColumn]"),
      ),
    ).toBe(false);
  });

  it.each(["投稿が 0 件", "読み込みに失敗"])(
    "タイムラインに投稿が無くても投稿欄だけの表示になる（%s）",
    (state) => {
      mountHome(screen);
      const section = timeline(screen);
      const rest =
        state === "投稿が 0 件"
          ? element("<section><ul></ul></section>")
          : element(
              '<div class="failed"><div role="alert">読み込めません</div><button>再読み込み</button></div>',
            );
      // 読み込み失敗の表示はタブの下に section として残る場合もある
      if (state === "読み込みに失敗") {
        const wrap = element("<section></section>");
        wrap.appendChild(rest);
        section.replaceWith(wrap);
      } else {
        section.replaceWith(rest);
      }

      apply();

      expect(isVisible(composerOf(screen))).toBe(true);
      expect(isVisible(q(".submit, [data-testid=tweetButtonInline]"))).toBe(
        true,
      );
      expect(isVisible(q("#tv-popup-toolbar"))).toBe(true);
      expect(isVisible(q("main section"))).toBe(false);
      expect(isVisible(q('[role="tablist"]'))).toBe(false);
      expect(isVisible(q('a[href="/home"]'))).toBe(false);
    },
  );

  it("投稿欄の操作列は隠れない（タイムラインに投稿が無いとき）", () => {
    mountHome(screen);
    timeline(screen).remove();

    apply();

    const tool = q(".toolbar, main form [aria-label]");
    expect(isVisible(tool)).toBe(true);
  });
});

// 追加する要素と、置き場所（body 直下のポータルか旧 DOM の #layers）
const LATER_ELEMENTS: [Screen, string, string][] = [
  [
    "新しい画面",
    "投稿の完了や失敗の通知",
    '<div><section aria-live="polite"><ol><li class="target">送信しました</li></ol></section></div>',
  ],
  [
    "以前の画面",
    "投稿の完了や失敗の通知",
    '<div><div data-testid="toast" role="alert" class="target">送信しました</div></div>',
  ],
  [
    "新しい画面",
    "絵文字の画面",
    '<div><div role="dialog" class="target"></div></div>',
  ],
  [
    "新しい画面",
    "GIF の画面",
    '<div><div role="dialog" class="target"></div></div>',
  ],
  [
    "新しい画面",
    "@ の入力候補",
    '<div><div role="listbox" class="target"></div></div>',
  ],
  [
    "新しい画面",
    "予約の日時の画面",
    '<div><div role="dialog" class="target"></div></div>',
  ],
  [
    "以前の画面",
    "予約の日時のダイアログ",
    '<div><div role="dialog" class="target"><select></select></div></div>',
  ],
  [
    "新しい画面",
    "連続投稿のダイアログ",
    `<div><div role="dialog" class="target">${newComposerForm()}</div></div>`,
  ],
  [
    "以前の画面",
    "連続投稿のダイアログ",
    `<div><div role="dialog" class="target">${legacyComposer({ submit: "tweetButton" })}</div></div>`,
  ],
  [
    "新しい画面",
    "確認や警告のダイアログ",
    '<div><div role="alertdialog" class="target"></div></div>',
  ],
  [
    "以前の画面",
    "確認や警告のダイアログ",
    '<div><div role="dialog" class="target" data-testid="confirmationSheetDialog"></div></div>',
  ],
];

function addLater(screen: Screen, markup: string): void {
  const parent = screen === "新しい画面" ? document.body : q("#layers");
  parent.appendChild(element(markup));
}

describe("X の通知と付属の画面", () => {
  it.each(LATER_ELEMENTS)(
    "X の通知と付属の画面は後から現れても隠れない（%s: %s）",
    (screen, _name, markup) => {
      mountHome(screen);
      apply();

      addLater(screen, markup);
      apply();

      expect(isVisible(q(".target"))).toBe(true);
      expect(isVisible(composerOf(screen))).toBe(true);
      expect(isVisible(timeline(screen))).toBe(false);
    },
  );

  it.each(SCREENS)(
    "PC の投稿カラムでも X の通知と付属の画面が隠れない（%s）",
    (screen) => {
      setMode("column");
      mountHome(screen);
      apply();

      addLater(
        screen,
        screen === "新しい画面"
          ? '<div><section aria-live="polite"><ol><li class="notice">完了</li></ol></section></div>'
          : '<div><div data-testid="toast" class="notice">完了</div></div>',
      );
      addLater(screen, '<div><div role="dialog" class="emoji"></div></div>');
      apply();

      expect(isVisible(q(".notice"))).toBe(true);
      expect(isVisible(q(".emoji"))).toBe(true);
    },
  );

  it("中身が後から入る body 直下の入れ物は空でも隠さない", () => {
    mountHome("新しい画面");
    const portal = element('<div class="portal"></div>');
    document.body.appendChild(portal);

    apply();

    expect(isVisible(portal)).toBe(true);
  });

  it("このアプリが body 直下に足す要素は隠し下部バーは残す", () => {
    mountHome("新しい画面");
    const ids = [
      "multi-column-x-header-customizer-root",
      "mcx-return-to-last-read-container",
      "mcx-return-to-last-read-toast",
    ];
    for (const id of ids) {
      document.body.appendChild(element(`<div id="${id}"></div>`));
    }

    apply();

    for (const id of ids) expect(isVisible(q(`#${id}`))).toBe(false);
    expect(isVisible(q("#tv-popup-toolbar"))).toBe(true);
  });

  it("新しい画面の DM と Grok のドックは隠す", () => {
    mountHome("新しい画面");
    const dock = buildDock();
    document.body.appendChild(dock);

    apply();

    expect(isVisible(dock)).toBe(false);
  });

  it("以前の画面の DM と Grok の引き出しは隠す", () => {
    mountHome("以前の画面");
    q("#layers").append(
      element('<div><div data-testid="DMDrawer"></div></div>'),
      element('<div data-testid="GrokDrawer"></div>'),
    );

    apply();

    expect(isVisible(q("[data-testid=DMDrawer]"))).toBe(false);
    expect(isVisible(q("[data-testid=GrokDrawer]"))).toBe(false);
  });
});

describe("投稿欄が無いとき", () => {
  function fabClicks(selector: string): ReturnType<typeof vi.fn> {
    const clicks = vi.fn();
    q(selector).addEventListener("click", clicks);
    return clicks;
  }

  const LEGACY_FAB =
    '<a data-testid="FloatingActionButtons_Tweet_Button" href="/compose/post">ポスト</a>';

  it("投稿ウィンドウでは投稿欄が見つからなくても投稿ボタンを自動で押さない", () => {
    document.body.innerHTML = LEGACY_FAB;
    const clicks = fabClicks("a");

    apply();

    expect(clicks).not.toHaveBeenCalled();
  });

  it("投稿カラムでは投稿画面へ移るボタンを押す", () => {
    setMode("column");
    document.body.appendChild(buildHomeNarrow());
    stubShown(() => [q("main form")]);
    const clicks = fabClicks("#app-frame > .contents > .sticky > button");

    apply();

    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("投稿カラムで投稿画面にいる間は投稿ボタンを押し直さない", () => {
    setMode("column");
    history.pushState(null, "", "/compose/post");
    document.body.innerHTML = LEGACY_FAB;
    const clicks = fabClicks("a");

    apply();

    expect(clicks).not.toHaveBeenCalled();
  });

  it("インラインの投稿欄が無ければダイアログの投稿欄を残してホームを隠す", () => {
    setMode("column");
    history.pushState(null, "", "/compose/post");
    document.body.appendChild(buildHomeNarrow());
    stubShown(() => [q("main form")]);
    const dialog = element(
      `<div><div role="dialog">${newComposerForm()}</div></div>`,
    );
    document.body.appendChild(dialog);

    apply();

    expect(isVisible(q("#app-frame"))).toBe(false);
    expect(isVisible(q('[role="dialog"] textarea'))).toBe(true);
  });

  it("以前の画面でダイアログの投稿欄を残すときも他の確認ダイアログと通知は隠さない", () => {
    setMode("column");
    mountHome("以前の画面");
    stubShown(() => [q(".composer")]);
    q("#layers").append(
      element(
        `<div><div role="dialog">${legacyComposer({ submit: "tweetButton" })}</div></div>`,
      ),
      element('<div><div role="dialog" class="confirm"></div></div>'),
      element('<div><div data-testid="toast" class="notice"></div></div>'),
    );

    apply();

    expect(isVisible(q(".confirm"))).toBe(true);
    expect(isVisible(q(".notice"))).toBe(true);
    expect(isVisible(q("main"))).toBe(false);
  });

  it("投稿ウィンドウでダイアログが閉じると裏の投稿欄の表示に戻る", () => {
    mountHome("新しい画面");
    // 自分が隠した投稿欄は表示されていない扱いになる
    let narrow = true;
    stubShown(() => [
      ...Array.from(document.querySelectorAll(`[${HIDDEN_ATTR}]`)),
      ...(narrow ? [q("main form")] : []),
    ]);
    const dialog = element(
      `<div><div role="dialog">${newComposerForm()}</div></div>`,
    );
    document.body.appendChild(dialog);
    apply();
    expect(isVisible(q("#app-frame"))).toBe(false);

    narrow = false;
    dialog.remove();
    apply();

    expect(isVisible(q("main form"))).toBe(true);
    expect(isVisible(q("main section"))).toBe(false);
  });

  it("投稿欄が一時的に無いときは前回の表示を保つ", () => {
    mountHome("新しい画面");
    apply();

    q("main form").remove();
    apply();

    expect(isVisible(q("main section"))).toBe(false);
  });
});

describe("再適用", () => {
  it("再適用しても style 要素を作り直さない", () => {
    mountHome("新しい画面");
    apply();
    const style = q("#mcx-compose-spotlight");
    const text = style.firstChild;

    apply();

    expect(q("#mcx-compose-spotlight")).toBe(style);
    expect(style.firstChild).toBe(text);
  });

  it("モードが定義されていないページでは何も公開しない", async () => {
    const published = window.__multiColumnX.applyComposeSpotlight;
    delete window.__multiColumnX.applyComposeSpotlight;
    delete window.__mcxComposeMode;
    vi.resetModules();

    await import("./compose_spotlight");

    expect(window.__multiColumnX.applyComposeSpotlight).toBeUndefined();
    window.__multiColumnX.applyComposeSpotlight = published;
  });
});
