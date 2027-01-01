import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Rust（commands/webview/column_activity.rs）がビルド済みスクリプトの後ろに足す呼び出し
const CALL = "window.__mcxColumnActivity();";

function query() {
  return window.__mcxColumnActivity?.();
}

function setBody(html: string) {
  document.body.innerHTML = html;
}

function inputOf(selector: string): HTMLInputElement {
  return document.querySelector(selector) as HTMLInputElement;
}

function setMedia(
  tag: "video" | "audio",
  state: {
    paused?: boolean;
    ended?: boolean;
    muted?: boolean;
    volume?: number;
  },
) {
  const media = document.createElement(tag);
  const values = {
    paused: false,
    ended: false,
    muted: false,
    volume: 1,
    ...state,
  };
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(media, key, { value, configurable: true });
  }
  document.body.appendChild(media);
}

beforeAll(async () => {
  await import("./column_activity");
});

afterEach(() => {
  document.body.innerHTML = "";
  history.replaceState({}, "", "/");
  vi.restoreAllMocks();
});

describe("入力途中の判定", () => {
  it("何も入力していなければ入力途中でなく音も出ていない", () => {
    setBody(
      '<div contenteditable="true"><br></div><textarea></textarea><input type="text">',
    );
    expect(query()).toEqual({ hasDraft: false, playingAudio: false });
  });

  it.each([
    ["返信の入力欄", '<div contenteditable="true">返信</div>'],
    ["textarea", "<textarea>本文</textarea>"],
    ["文字の入力欄", '<input type="text" value="x">'],
    ["type 指定の無い入力欄", '<input value="x">'],
    ["メールの入力欄", '<input type="email" value="a@example.com">'],
  ])("返信を入力途中（%s）は入力途中とする", (_name, html) => {
    setBody(html);
    // value 属性ではなく、利用者が入力した状態にする
    const field = document.body.firstElementChild;
    if (field instanceof HTMLInputElement) {
      field.defaultValue = "";
      field.value = "入力した文字";
    }
    expect(query()?.hasDraft).toBe(true);
  });

  it("画像を添付しただけでも入力途中とする", () => {
    setBody('<div data-testid="attachments"><img></div>');
    expect(query()?.hasDraft).toBe(true);
  });

  it.each([
    ["空白だけの入力欄", '<div contenteditable="true">  \n </div>'],
    ["チェックボックス", '<input type="checkbox" value="on" checked>'],
    ["非表示の指定がある入力欄", '<input type="hidden" value="x">'],
    ["読み取り専用の入力欄", '<input type="text" value="x" readonly>'],
    [
      "親が display:none",
      '<div style="display:none"><textarea>本文</textarea></div>',
    ],
    ["visibility:hidden", '<textarea style="visibility:hidden">x</textarea>'],
    ["hidden 属性", '<div hidden><div contenteditable="true">x</div></div>'],
    [
      "非表示の添付",
      '<div style="display:none"><div data-testid="attachments"></div></div>',
    ],
  ])("%s は入力途中としない", (_name, html) => {
    setBody(html);
    expect(query()?.hasDraft).toBe(false);
  });

  it("検索欄にURLの検索語が入っているだけなら入力途中としない", () => {
    history.replaceState({}, "", "/search?q=%E7%8C%AB");
    setBody('<input data-testid="SearchBox_Search_Input" type="text">');
    inputOf("input").value = "猫";
    expect(query()?.hasDraft).toBe(false);
  });

  it("検索欄の値が最初から入っている値のままなら入力途中としない", () => {
    setBody('<input type="search" value="猫">');
    expect(query()?.hasDraft).toBe(false);
  });

  it("検索欄の検索語を書き換えていれば入力途中とする", () => {
    history.replaceState({}, "", "/search?q=cat");
    setBody('<input data-testid="SearchBox_Search_Input" type="text">');
    inputOf("input").value = "dog";
    expect(query()?.hasDraft).toBe(true);
  });

  it("初期値ごと書き換わる検索欄でも、URLの検索語と違えば入力途中とする", () => {
    history.replaceState({}, "", "/search?q=cat");
    setBody(
      '<input data-testid="SearchBox_Search_Input" type="text" value="dog">',
    );
    expect(query()?.hasDraft).toBe(true);
  });

  it("検索欄でない入力欄はURLの検索語と同じ値でも入力途中とする", () => {
    history.replaceState({}, "", "/search?q=cat");
    setBody('<input type="text">');
    inputOf("input").value = "cat";
    expect(query()?.hasDraft).toBe(true);
  });
});

describe("音の出る再生の判定", () => {
  it.each(["video", "audio"] as const)(
    "%s が音を出して再生されていると再生中とする",
    (tag) => {
      setMedia(tag, {});
      expect(query()?.playingAudio).toBe(true);
    },
  );

  it.each([
    ["一時停止中の動画", { paused: true }],
    ["再生し終えた動画", { ended: true }],
    ["音を消して再生中の動画", { muted: true }],
    ["音量が0の動画", { volume: 0 }],
  ])("%s は再生中としない", (_name, state) => {
    setMedia("video", state);
    expect(query()?.playingAudio).toBe(false);
  });
});

describe("確かめられないページ", () => {
  it("読み込み前のページは null を返す", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    setBody("<textarea>x</textarea>");
    expect(query()).toBeNull();
  });
});

describe("ビルド済みスクリプト", () => {
  it("繰り返し評価しても呼び出しの結果が評価の値になる", () => {
    const built = Object.values(
      import.meta.glob("../column_activity.js", {
        query: "?raw",
        import: "default",
        eager: true,
      }) as Record<string, string>,
    )[0];
    const evaluate = () => (0, eval)(`${built}\n${CALL}`) as unknown;
    setBody("<textarea>本文</textarea>");
    expect(evaluate()).toEqual({ hasDraft: true, playingAudio: false });
    expect(evaluate()).toEqual({ hasDraft: true, playingAudio: false });
  });
});
