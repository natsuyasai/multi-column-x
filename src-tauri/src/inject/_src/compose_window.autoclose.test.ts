// @vitest-environment-options { "url": "https://x.com/home" }
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "./i18n";
import "./dom_observer";
import "./compose_dom";
import {
  element,
  legacyComposer,
  newComposerForm,
  q,
  SCREENS,
  stubShown,
  trackObservers,
  type Screen,
} from "./compose_test_dom";

const OWN_LABEL = "compose-test";
const GRAPHQL = "https://x.com/i/api/graphql/abc/";

type Outcome = "load" | "error" | "abort";

const xhrLog: {
  sent: unknown[][];
  opened: unknown[][];
  sendError: Error | null;
} = { sent: [], opened: [], sendError: null };

class FakeXhr extends EventTarget {
  open(...args: unknown[]): void {
    xhrLog.opened.push(args);
  }
  send(...args: unknown[]): void {
    if (xhrLog.sendError) throw xhrLog.sendError;
    xhrLog.sent.push(args);
  }
  finish(outcome: Outcome = "load"): void {
    this.dispatchEvent(new Event(outcome));
    this.dispatchEvent(new Event("loadend"));
  }
}

interface Pending {
  promise: Promise<Response>;
  resolve: () => Response;
  reject: (error: Error) => void;
}

let pendings: Pending[] = [];
const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
  let resolve!: (response: Response) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Response>((ok, ng) => {
    resolve = ok;
    reject = ng;
  });
  pendings.push({
    promise,
    reject,
    resolve: () => {
      const response = new Response('{"data":1}');
      resolve(response);
      return response;
    },
  });
  return promise;
});

const invoke =
  vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();
let storedKeepOpen: boolean;

async function openWindow(
  options: { keepOpen?: boolean; mode?: "window" | "column" } = {},
): Promise<void> {
  storedKeepOpen = options.keepOpen ?? false;
  window.__mcxComposeMode = options.mode ?? "window";
  vi.resetModules();
  await import("./compose_window");
  await vi.advanceTimersByTimeAsync(0);
}

interface Composer {
  text?: string;
  /** 投稿ボタンが押せる（本文が空なら画像だけが残っている状態） */
  enabled?: boolean;
}

function mountComposer(
  options: Composer = {},
  screen: Screen = "新しい画面",
): void {
  const body =
    screen === "新しい画面"
      ? newComposerForm(options)
      : legacyComposer(options);
  document.body.innerHTML = `<main>${body}</main><div id="tv-popup-toolbar"></div>`;
}

function closeCalls(): unknown[] {
  return invoke.mock.calls
    .filter(([cmd]) => cmd === "close_popup_window")
    .map(([, args]) => args);
}

/** 新しい画面の送信（fetch）。戻り値を呼ぶと応答が返る */
function startFetch(name = "CreateTweet"): () => Promise<void> {
  void window.fetch(`${GRAPHQL}${name}`, { method: "POST" });
  const pending = pendings[pendings.length - 1];
  return async () => {
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);
  };
}

/** 以前の画面の送信（XHR） */
function startXhr(name = "CreateTweet", xhr = new XMLHttpRequest()) {
  const fake = xhr as unknown as FakeXhr;
  xhr.open("POST", `${GRAPHQL}${name}`);
  xhr.send("{}");
  return (outcome?: Outcome) => fake.finish(outcome);
}

async function send(name = "CreateTweet"): Promise<void> {
  await startFetch(name)();
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const CLOSED_ONCE = [{ label: OWN_LABEL }];

let disconnectObservers: () => void;

beforeEach(() => {
  disconnectObservers = trackObservers();
  vi.useFakeTimers();
  stubShown();
  pendings = [];
  fetchMock.mockClear();
  xhrLog.sent = [];
  xhrLog.opened = [];
  xhrLog.sendError = null;
  vi.stubGlobal(
    "XMLHttpRequest",
    class extends FakeXhr {} as unknown as typeof XMLHttpRequest,
  );
  // 前のテストの差し替えが残らないようにする
  Object.assign(XMLHttpRequest.prototype, {
    open: FakeXhr.prototype.open,
    send: FakeXhr.prototype.send,
  });
  window.fetch = fetchMock;
  window.__mcxComposeSendPatched = undefined;
  window.__mcxComposeSendListener = undefined;
  window.__mcxComposeOnHidden = undefined;
  invoke.mockReset().mockImplementation((cmd) => {
    if (cmd === "get_compose_keep_open") return Promise.resolve(storedKeepOpen);
    return Promise.resolve();
  });
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: () => Promise.resolve(() => {}) },
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWebview: { label: OWN_LABEL } },
  };
  mountComposer();
});

afterEach(() => {
  disconnectObservers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.__TAURI__ = undefined;
  window.__TAURI_INTERNALS__ = undefined;
});

describe("送信が終わって 1 秒後のピンと投稿欄の状態で閉じるかが決まる", () => {
  const rows: [string, boolean, string, () => void, boolean][] = [
    ["オフ×投稿×空→閉じる", false, "CreateTweet", () => {}, true],
    [
      "オフ×予約×空→閉じる",
      false,
      "scheduleTweetCreateMutation",
      () => {},
      true,
    ],
    [
      "オフ×本文が残る→閉じない",
      false,
      "CreateTweet",
      () => mountComposer({ text: "テスト", enabled: true }),
      false,
    ],
    [
      "オフ×画像だけ残る→閉じない",
      false,
      "CreateTweet",
      () => mountComposer({ enabled: true }),
      false,
    ],
    [
      "オフ×投稿欄が見つからない→閉じない",
      false,
      "CreateTweet",
      () => {
        document.body.innerHTML = '<div id="tv-popup-toolbar"></div>';
      },
      false,
    ],
    ["オン×投稿×空→閉じない", true, "CreateTweet", () => {}, false],
    [
      "オン×予約×空→閉じない",
      true,
      "scheduleTweetCreateMutation",
      () => {},
      false,
    ],
  ];

  it.each(rows)("%s", async (_, keepOpen, name, arrange, closes) => {
    await openWindow({ keepOpen });
    const finish = startFetch(name);
    arrange();

    await finish();
    await wait(1000);

    expect(closeCalls()).toEqual(closes ? CLOSED_ONCE : []);
  });
});

describe("新旧どちらの X の画面でも送信の終了が分かる", () => {
  it.each(["CreateTweet", "scheduleTweetCreateMutation"])(
    "新しい画面の fetch の %s",
    async (name) => {
      await openWindow();

      await send(name);
      await wait(1000);

      expect(closeCalls()).toEqual(CLOSED_ONCE);
    },
  );

  it.each(["CreateTweet", "CreateScheduledTweet"])(
    "以前の画面の XHR の %s",
    async (name) => {
      mountComposer({}, "以前の画面");
      await openWindow();

      startXhr(name)();
      await wait(1000);

      expect(closeCalls()).toEqual(CLOSED_ONCE);
    },
  );

  it.each(SCREENS)(
    "相対パスと Request で送っても分かる（%s）",
    async (screen) => {
      mountComposer({}, screen);
      await openWindow();
      const input =
        screen === "新しい画面"
          ? new Request(`${GRAPHQL}CreateTweet`, { method: "POST" })
          : "/i/api/graphql/abc/CreateTweet?x=1";

      void window.fetch(input);
      pendings[0].resolve();
      await wait(1000);

      expect(closeCalls()).toEqual(CLOSED_ONCE);
    },
  );
});

describe("送信が終わって 1 秒たつまでは閉じない", () => {
  it("0.9 秒では閉じず 1 秒で閉じる", async () => {
    await openWindow();

    await send();
    await wait(900);
    expect(closeCalls()).toEqual([]);

    await wait(100);
    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });
});

describe("投稿以外の通信では閉じない", () => {
  it.each([
    ["HomeTimeline", `${GRAPHQL}HomeTimeline`],
    ["下書きの保存", `${GRAPHQL}CreateDraftTweet`],
    ["名前が前方だけ一致する通信", `${GRAPHQL}CreateTweetDraft`],
    ["名前が後方だけ一致する通信", `${GRAPHQL}UndoCreateTweet`],
    [
      "X 以外のホストの同名の通信",
      "https://example.com/i/api/graphql/abc/CreateTweet",
    ],
    [
      "X に似た名前のホストの同名の通信",
      "https://notx.com/i/api/graphql/abc/CreateTweet",
    ],
  ])("%s", async (_, url) => {
    await openWindow();

    void window.fetch(url);
    pendings[0].resolve();
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.send();
    (xhr as unknown as FakeXhr).finish();
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });
});

describe("送信中に通信が切れたとき本文が残っていれば閉じない", () => {
  it("fetch の拒否", async () => {
    await openWindow();
    startFetch();
    mountComposer({ text: "テスト", enabled: true });

    pendings[0].reject(new Error("offline"));
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });

  it.each(["error", "abort"] as const)("XHR の %s", async (outcome) => {
    await openWindow();
    const finish = startXhr();
    mountComposer({ text: "テスト", enabled: true });

    finish(outcome);
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });
});

describe("連続投稿は最後の 1 件が終わるまで閉じない", () => {
  it("1 件目の終了 0.3 秒後に 2 件目が始まる場合", async () => {
    await openWindow();
    await send();
    await wait(300);
    const finishSecond = startFetch();
    await wait(2000);
    expect(closeCalls()).toEqual([]);

    await finishSecond();
    await wait(999);
    expect(closeCalls()).toEqual([]);
    await wait(1);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });

  it("重なって送信される場合", async () => {
    await openWindow();
    const finishFirst = startFetch();
    const finishSecond = startFetch();
    await finishFirst();
    await wait(2000);
    expect(closeCalls()).toEqual([]);

    await finishSecond();
    await wait(1000);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });

  it("連続投稿の 2 件目が失敗したとき閉じない", async () => {
    await openWindow();
    await send();
    startFetch();
    mountComposer({ text: "2 件目", enabled: true });

    pendings[1].reject(new Error("offline"));
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });

  it("ダイアログに本文が残っているとき裏の投稿欄が空でも閉じない", async () => {
    await openWindow();
    document.body.appendChild(
      element(
        `<div role="dialog">${newComposerForm({ text: "残り", enabled: true })}</div>`,
      ),
    );

    await send();
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });

  it("1 秒待つ間に次の本文を入力すると閉じない", async () => {
    await openWindow();
    await send();
    await wait(500);

    q<HTMLTextAreaElement>("textarea").value = "次の投稿";
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });
});

describe("1 秒待つ間にピンを切り替えると切り替えた後の値に従う", () => {
  it("オフからオンにすると閉じない", async () => {
    await openWindow({ keepOpen: false });
    await send();
    await wait(500);

    q("#tv-compose-pin-button").click();
    await wait(2000);

    expect(closeCalls()).toEqual([]);
  });

  it("オンからオフにすると閉じる", async () => {
    await openWindow({ keepOpen: true });
    await send();
    await wait(500);

    q("#tv-compose-pin-button").click();
    await wait(500);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });

  it("送信していないときにピンをオフにしても閉じない", async () => {
    await openWindow({ keepOpen: true });

    q("#tv-compose-pin-button").click();
    await wait(5000);

    expect(closeCalls()).toEqual([]);
  });
});

describe("手動で閉じた後は自動で閉じない", () => {
  it("閉じるのを待つ間に手動で閉じて開き直すと自動で閉じない", async () => {
    await openWindow();
    await send();
    await wait(500);

    window.__mcxComposeOnHidden?.();
    await wait(5000);

    expect(closeCalls()).toEqual([]);
  });

  it("送信中に手動で閉じ、非表示の間に送信が終わっても、開き直した後に閉じない", async () => {
    await openWindow();
    const finish = startFetch();

    window.__mcxComposeOnHidden?.();
    await finish();
    await wait(5000);

    expect(closeCalls()).toEqual([]);
  });

  it("その後の新しい送信ではまた閉じる", async () => {
    await openWindow();
    await send();
    window.__mcxComposeOnHidden?.();
    await wait(5000);

    await send();
    await wait(1000);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });
});

describe("送信を見守る処理は X の通信の結果を変えない", () => {
  it("fetch は同じ Promise と Response を返し、本文は未読で、通信は増えない", async () => {
    await openWindow();
    const init = { method: "POST", body: "{}" };

    const promise = window.fetch(`${GRAPHQL}CreateTweet`, init);
    const response = pendings[0].resolve();
    await wait(2000);

    expect(promise).toBe(pendings[0].promise);
    await expect(promise).resolves.toBe(response);
    expect(response.bodyUsed).toBe(false);
    expect(fetchMock.mock.calls).toEqual([[`${GRAPHQL}CreateTweet`, init]]);
  });

  it("fetch の拒否は同じ例外で届く", async () => {
    await openWindow();
    const error = new Error("offline");

    const promise = window.fetch(`${GRAPHQL}CreateTweet`);
    pendings[0].reject(error);

    await expect(promise).rejects.toBe(error);
  });

  it("XHR は同じ引数で開いて送り、通信は増えない", async () => {
    await openWindow();
    const xhr = new XMLHttpRequest();

    xhr.open("POST", `${GRAPHQL}CreateTweet`, true);
    xhr.send("body");

    expect(xhrLog.opened).toEqual([["POST", `${GRAPHQL}CreateTweet`, true]]);
    expect(xhrLog.sent).toEqual([["body"]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("XHR の send の例外はそのまま届き、後の送信では閉じる", async () => {
    await openWindow();
    const error = new Error("InvalidStateError");
    xhrLog.sendError = error;

    expect(() => startXhr()).toThrow(error);
    xhrLog.sendError = null;
    startXhr()();
    await wait(1000);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });

  it("同じ XHR を使い回しても送信のたびに終了が分かる", async () => {
    await openWindow();
    const xhr = new XMLHttpRequest();
    startXhr("CreateTweet", xhr)();
    mountComposer({ text: "テスト", enabled: true });
    await wait(1000);

    mountComposer();
    startXhr("CreateTweet", xhr)();
    await wait(1000);
    startXhr("HomeTimeline", xhr)();
    await wait(1000);

    expect(closeCalls()).toEqual(CLOSED_ONCE);
  });

  it("観測側で例外が起きても通信は続く", async () => {
    await openWindow();
    const fail = () => {
      throw new Error("observer");
    };
    window.__mcxComposeSendListener = {
      sendStarted: () => {},
      sendFinished: fail,
    };
    const promise = window.fetch(`${GRAPHQL}CreateTweet`);
    startXhr()();
    pendings[0].resolve();
    await wait(0);

    window.__mcxComposeSendListener = {
      sendStarted: fail,
      sendFinished: fail,
    };
    void window.fetch(`${GRAPHQL}CreateTweet`);
    startXhr();

    await expect(promise).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(xhrLog.sent).toHaveLength(2);
  });
});

describe("投稿カラムには投稿後に閉じる動きが無い", () => {
  it("通信を差し替えず、送信しても閉じない", async () => {
    const { open, send: originalSend } = XMLHttpRequest.prototype;

    await openWindow({ mode: "column" });

    expect(window.fetch).toBe(fetchMock);
    expect(XMLHttpRequest.prototype.open).toBe(open);
    expect(XMLHttpRequest.prototype.send).toBe(originalSend);
    expect(window.__mcxComposeOnHidden).toBeUndefined();
  });
});
