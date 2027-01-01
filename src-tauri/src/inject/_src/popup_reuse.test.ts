// @vitest-environment-options {"url":"https://x.com/user/status/1/photo/1"}
// popup_reuse.ts は IIFE のため import 時に実行される。vi.resetModules で読み込み直して、
// 新しいページとして扱う。動画の自動再生は popup_video_autoplay.ts と組み合わせて確かめる。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./i18n";

const PHOTO_A = "https://x.com/user/status/1/photo/1";
const PHOTO_B = "https://x.com/user/status/2/photo/1";
const VIDEO_A = "https://x.com/user/status/1/video/1";
const VIDEO_B = "https://x.com/user/status/2/video/1";
const STORAGE_KEY = "mcx-popup-target";

const added: Array<Parameters<Document["addEventListener"]>> = [];
const reload = vi.fn();
let playMock: ReturnType<typeof vi.fn<(this: HTMLMediaElement) => void>>;
let pauseMock: ReturnType<typeof vi.fn<(this: HTMLMediaElement) => void>>;

const cover = () => document.getElementById("mcx-popup-reuse-cover");
const reuse = () => {
  const api = window.__mcxPopupReuse;
  if (!api) throw new Error("__mcxPopupReuse が無い");
  return api;
};

async function loadPage(targetHref: string): Promise<void> {
  vi.resetModules();
  delete window.__mcxVideoAutoplayStarted;
  window.__mcxTargetHref = targetHref;
  await import("./popup_reuse");
  await import("./popup_video_autoplay");
}

/** jsdom はレイアウトしないため、要素の位置と大きさを与える。 */
function place(element: Element, width: number, left = 0, height = 300): void {
  element.getBoundingClientRect = () =>
    ({ left, top: 0, width, height }) as DOMRect;
}

function viewer(): HTMLElement {
  const existing = document.querySelector<HTMLElement>('[role="dialog"]');
  if (existing) return existing;
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.appendChild(dialog);
  return dialog;
}

/** X と同じく絶対 URL にする（相対 URL は移動後のパスで解決し直される）。 */
function setSource(element: Element, src: string): void {
  element.setAttribute("src", `https://pbs.twimg.com/media/${src}`);
}

function addImage(
  src: string,
  { loaded = true, width = 600, left = 0, height = 300 } = {},
): HTMLImageElement {
  const image = document.createElement("img");
  setSource(image, src);
  Object.defineProperty(image, "complete", { get: () => loaded });
  Object.defineProperty(image, "naturalWidth", {
    get: () => (loaded ? 1200 : 0),
  });
  place(image, width, left, height);
  viewer().appendChild(image);
  return image;
}

function addVideo(src: string, { readyState = 4 } = {}): HTMLVideoElement {
  const video = document.createElement("video");
  setSource(video, src);
  Object.defineProperty(video, "readyState", {
    value: readyState,
    configurable: true,
  });
  place(video, 600);
  viewer().appendChild(video);
  return video;
}

/** X がページ内の移動（popstate）でビューアを作り直すのを模擬する。 */
function renderOnNavigate(render: () => void): void {
  window.addEventListener(
    "popstate",
    () => {
      document.body.innerHTML = "";
      render();
    },
    { once: true },
  );
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const playedElements = () => playMock.mock.contexts;

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear();
  sessionStorage.clear();
  history.replaceState(null, "", PHOTO_A);
  document.body.innerHTML = "";
  // jsdom の location.reload は差し替えられないため、location ごと置き換える
  const actual = window.location;
  vi.stubGlobal("location", {
    get origin() {
      return actual.origin;
    },
    get hostname() {
      return actual.hostname;
    },
    get pathname() {
      return actual.pathname;
    },
    reload,
  });
  playMock = vi.fn<(this: HTMLMediaElement) => void>();
  pauseMock = vi.fn<(this: HTMLMediaElement) => void>();
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    playMock.call(this);
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
    pauseMock.call(this);
  };
  const original = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((...args) => {
    added.push(args);
    original(...args);
  });
});

// 監視・タイマー・購読を残すと、後のテストや環境の破棄後に動いてしまう
afterEach(() => {
  window.__mcxPopupReuse?.onHidden();
  window.__mcxPopupVideoAutoplay?.stop();
  added
    .splice(0)
    .forEach((args) => document.removeEventListener(args[0], args[1], args[2]));
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.__mcxPopupReuse;
  delete window.__mcxPopupVideoAutoplay;
  delete window.__mcxTargetHref;
});

describe("対象が表示されるまで読み込み中の印で前回の内容を隠す", () => {
  beforeEach(async () => {
    await loadPage(PHOTO_A);
    addImage("a.jpg");
    reuse().onHidden();
  });

  it("前回の内容が残る間は印で隠れ、対象の画像が表示されると印は消える", async () => {
    reuse().open(PHOTO_B);
    await wait(500);
    expect(cover()?.getAttribute("role")).toBe("status");
    expect(cover()?.textContent).toBe("読み込み中");

    addImage("b.jpg");
    await wait(50);
    expect(cover()).toBeNull();
  });

  it("切り替えた時点で印が無くても出し直す", () => {
    cover()?.remove();

    reuse().open(PHOTO_B);

    expect(cover()).not.toBeNull();
  });

  it("ページ内の移動で対象のパスへ切り替える", () => {
    const popped = vi.fn(() => location.pathname);
    window.addEventListener("popstate", popped, { once: true });

    reuse().open(PHOTO_B);

    expect(popped).toHaveReturnedWith("/user/status/2/photo/1");
    expect(window.__mcxTargetHref).toBe(PHOTO_B);
  });

  it("前回と同じ要素でも中身が差し替われば印は消える", async () => {
    const image = document.querySelector("img") as HTMLImageElement;
    reuse().open(PHOTO_B);
    setSource(image, "b.jpg");
    await wait(50);

    expect(cover()).toBeNull();
  });

  it("読み込みが終わっていない画像や小さい画像では印は消えない", async () => {
    reuse().open(PHOTO_B);
    addImage("b.jpg", { loaded: false });
    addImage("icon.jpg", { width: 250, height: 250 });
    await wait(500);

    expect(cover()).not.toBeNull();
  });

  it("幅が狭い縦長の画像でも、表示されると印は消える", async () => {
    reuse().open(PHOTO_B);
    addImage("b.jpg", { width: 180, height: 700 });
    await wait(100);

    expect(cover()).toBeNull();
  });

  it("画面の外にあった隣の画像が表示されると印は消える", async () => {
    const neighbor = addImage("a2.jpg", { left: 2000 });
    reuse().open("https://x.com/user/status/1/photo/2");
    await wait(500);
    expect(cover()).not.toBeNull();

    place(neighbor, 600);
    await wait(50);
    expect(cover()).toBeNull();
  });

  it("前回と同じ対象を開いた場合は残っている内容で印が消える", async () => {
    reuse().open(PHOTO_A);
    await wait(50);

    expect(cover()).toBeNull();
  });
});

describe("画像で開いたポップアップを動画で使うと自動再生される", () => {
  it("切り替えた先の動画が自動再生される", async () => {
    await loadPage(PHOTO_A);
    addImage("a.jpg");
    reuse().onHidden();
    let video: HTMLVideoElement | undefined;
    renderOnNavigate(() => {
      video = addVideo("b.mp4");
    });

    reuse().open(VIDEO_B);
    await wait(50);

    expect(playedElements()).toEqual([video]);
    expect(cover()).toBeNull();
  });

  it("切り替え前の動画が残っていても、後から現れた対象の動画が自動再生される", async () => {
    history.replaceState(null, "", VIDEO_A);
    await loadPage(VIDEO_A);
    const old = addVideo("a.mp4");
    reuse().onHidden();
    playMock.mockClear();

    reuse().open(VIDEO_B);
    await wait(100);
    expect(playMock).not.toHaveBeenCalled();
    expect(cover()).not.toBeNull();

    old.remove();
    const video = addVideo("b.mp4");
    await wait(100);
    expect(playedElements()).toEqual([video]);
    expect(cover()).toBeNull();
  });
});

describe("切り替え前の再生ボタン", () => {
  it("切り替え前の再生ボタンは押さず、対象の再生ボタンだけを押す", async () => {
    history.replaceState(null, "", VIDEO_A);
    await loadPage(VIDEO_A);
    reuse().onHidden();
    const area = document.createElement("div");
    area.setAttribute("data-testid", "swipe-to-dismiss");
    document.body.appendChild(area);
    const addPlayButton = () => {
      const button = document.createElement("button");
      button.setAttribute("data-testid", "playButton");
      const clicked = vi.fn();
      button.addEventListener("click", clicked);
      area.appendChild(button);
      return { button, clicked };
    };
    const old = addPlayButton();

    reuse().open(VIDEO_B);
    await wait(2000);
    expect(old.clicked).not.toHaveBeenCalled();

    old.button.remove();
    const current = addPlayButton();
    await wait(2000);
    expect(current.clicked).toHaveBeenCalled();
  });
});

describe("動画で開いたポップアップを画像で使うと動画の自動再生は行われない", () => {
  it("切り替えた先に動画があっても再生しない", async () => {
    history.replaceState(null, "", VIDEO_A);
    await loadPage(VIDEO_A);
    reuse().onHidden();
    renderOnNavigate(() => {
      addImage("b.jpg");
      addVideo("b.mp4");
    });

    reuse().open(PHOTO_B);
    await wait(2000);

    expect(playMock).not.toHaveBeenCalled();
  });
});

describe("閉じると動画と音声が止まり、保持中に再生が始まらない", () => {
  it("閉じると動画と音声が停止する", async () => {
    await loadPage(PHOTO_A);
    const video = addVideo("a.mp4");
    const audio = document.createElement("audio");
    document.body.appendChild(audio);

    reuse().onHidden();

    expect(pauseMock.mock.contexts).toEqual([video, audio]);
  });

  it("保持している間に再生が始まるとすぐに止め、使い回した後は止めない", async () => {
    await loadPage(PHOTO_A);
    reuse().onHidden();
    const video = addVideo("a.mp4");

    video.dispatchEvent(new Event("play"));
    expect(pauseMock.mock.contexts).toEqual([video]);

    pauseMock.mockClear();
    reuse().open(PHOTO_B);
    video.dispatchEvent(new Event("play"));
    expect(pauseMock).not.toHaveBeenCalled();
  });

  it("再生の開始を待っている間に閉じると、後から現れた動画を再生しない", async () => {
    history.replaceState(null, "", VIDEO_A);
    await loadPage(VIDEO_A);
    reuse().onHidden();

    addVideo("a.mp4");
    await wait(2000);

    expect(playMock).not.toHaveBeenCalled();
    expect(window.__mcxTargetHref).toBe("");
  });

  it("再生ボタンの押し直しを待っている間に閉じると押さない", async () => {
    history.replaceState(null, "", VIDEO_A);
    await loadPage(VIDEO_A);
    const area = document.createElement("div");
    area.setAttribute("data-testid", "swipe-to-dismiss");
    const button = document.createElement("button");
    button.setAttribute("data-testid", "playButton");
    const clicked = vi.fn();
    button.addEventListener("click", clicked);
    area.appendChild(button);

    reuse().onHidden();
    document.body.appendChild(area);
    await wait(10000);

    expect(clicked).not.toHaveBeenCalled();
  });

  it("音ありの再生が拒否される前に閉じると、ミュートでの再生もしない", async () => {
    history.replaceState(null, "", VIDEO_A);
    let rejectPlay: (reason: Error) => void = () => {};
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      playMock.call(this);
      return new Promise<void>((_resolve, reject) => {
        rejectPlay = reject;
      });
    };
    await loadPage(VIDEO_A);
    const video = addVideo("a.mp4");
    await wait(0);
    expect(playedElements()).toEqual([video]);

    reuse().onHidden();
    rejectPlay(new Error("NotAllowedError"));
    await wait(0);

    expect(playedElements()).toEqual([video]);
  });
});

describe("10 秒以内に表示されなければ対象のページを読み込み直す", () => {
  beforeEach(async () => {
    await loadPage(PHOTO_A);
    addImage("a.jpg");
    reuse().onHidden();
    reuse().open(PHOTO_B);
  });

  it("10 秒たつと印を外して読み込み直す", async () => {
    await wait(9999);
    expect(reload).not.toHaveBeenCalled();

    await wait(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(cover()).toBeNull();
  });

  it("10 秒以内に表示されれば読み込み直さない", async () => {
    addImage("b.jpg");
    await wait(20000);

    expect(reload).not.toHaveBeenCalled();
  });

  it("読み込み直しを待つ間に閉じると読み込み直さない", async () => {
    await wait(5000);
    reuse().onHidden();
    await wait(20000);

    expect(reload).not.toHaveBeenCalled();
    expect(cover()).not.toBeNull();
  });

  it("続けて開き直すと 10 秒は最後に開いた時から数える", async () => {
    await wait(9000);
    reuse().open(PHOTO_A);
    reuse().open(PHOTO_B);
    await wait(9000);

    expect(reload).not.toHaveBeenCalled();
  });
});

describe("読み込み直した後は前回ではなく今回の画像・動画を開く", () => {
  it("画像 A で作られたページが読み込み直されると画像 B が対象になる", async () => {
    await loadPage(PHOTO_A);
    reuse().open(PHOTO_B);
    reuse().onHidden();
    reuse().open(PHOTO_B);

    // 読み込み直すと起動スクリプトは最初の対象を再び設定する
    await loadPage(PHOTO_A);

    expect(window.__mcxTargetHref).toBe(PHOTO_B);
  });

  it("隠れている間に読み込み直されても、対象を空にして再生を止める", async () => {
    await loadPage(VIDEO_A);
    reuse().onHidden();

    // 読み込み直しでは、前のページの監視は残らない
    added.splice(0).forEach((args) => document.removeEventListener(...args));
    await loadPage(VIDEO_A);
    const video = addVideo("a.mp4");
    pauseMock.mockClear();
    video.dispatchEvent(new Event("play"));

    expect(window.__mcxTargetHref).toBe("");
    expect(pauseMock.mock.contexts).toEqual([video]);
  });

  it("使い回していないページでは起動時の対象のままになる", async () => {
    await loadPage(PHOTO_A);

    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.__mcxTargetHref).toBe(PHOTO_A);
  });
});

describe("使い回せない状態で閉じたポップアップは保持しない", () => {
  let readyState: DocumentReadyState;

  beforeEach(async () => {
    readyState = "complete";
    vi.spyOn(document, "readyState", "get").mockImplementation(
      () => readyState,
    );
    await loadPage(PHOTO_A);
    addImage("a.jpg");
  });

  it("画像を表示しているだけなら保持できる", () => {
    expect(reuse().onHidden()).toBe(true);
  });

  it("投稿の本文だけを表示していて入力欄が空なら保持できる", () => {
    document.body.innerHTML =
      '<article></article><div contenteditable="true"> </div><textarea> </textarea>';

    expect(reuse().onHidden()).toBe(true);
  });

  it.each([
    ["返信の入力途中", '<div contenteditable="true">返信</div>'],
    ["テキスト欄の入力途中", "<textarea>返信</textarea>"],
    ["画像を添付した返信の入力途中", '<div data-testid="attachments"></div>'],
  ])("%sなら保持しない", (_name, html) => {
    viewer().insertAdjacentHTML("beforeend", html);

    expect(reuse().onHidden()).toBe(false);
  });

  it("X 以外のページを表示中なら保持しない", () => {
    vi.stubGlobal("location", new URL("https://example.com/"));

    expect(reuse().onHidden()).toBe(false);
  });

  it.each(["/login", "/i/flow/login", "/account/access"])(
    "ログイン画面（%s）を表示中なら保持しない",
    (path) => {
      history.replaceState(null, "", path);

      expect(reuse().onHidden()).toBe(false);
    },
  );

  it("ログイン画面と同じ文字で始まるだけのユーザーの投稿は保持できる", () => {
    history.replaceState(null, "", "/accounting/status/1/photo/1");

    expect(reuse().onHidden()).toBe(true);
  });

  it("読み込み中でも、返信の入力途中なら待たずに保持しない", () => {
    readyState = "interactive";
    viewer().insertAdjacentHTML("beforeend", "<textarea>返信</textarea>");

    expect(reuse().onHidden()).toBe(false);
  });

  it("読み込みが終わっていないポップアップは、終わると使えるようになる", () => {
    readyState = "interactive";
    expect(reuse().onHidden()).toBe("loading");

    readyState = "complete";
    expect(reuse().onHidden()).toBe(true);
  });

  it("本文がまだ表示されていない間は、読み込み中として扱う", () => {
    document.body.innerHTML = "";

    expect(reuse().onHidden()).toBe("loading");
  });

  it("読み込みが終わるのを待つ間に始まった動画はすぐに止める", () => {
    readyState = "interactive";
    reuse().onHidden();
    const video = addVideo("a.mp4");
    pauseMock.mockClear();

    video.dispatchEvent(new Event("play"));

    expect(pauseMock.mock.contexts).toContain(video);
  });
});
