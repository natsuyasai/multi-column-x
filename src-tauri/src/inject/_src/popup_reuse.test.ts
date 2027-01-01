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
const PREVIEW_A = "https://pbs.twimg.com/media/previewA?format=jpg&name=small";
const PREVIEW_B = "https://pbs.twimg.com/media/previewB?format=jpg&name=small";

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
  delete window.__mcxPopupPreviewImage;
});

describe("対象が表示されるまで読み込み中の印で前回の内容を隠す", () => {
  beforeEach(async () => {
    await loadPage(PHOTO_A);
    addImage("a.jpg");
    reuse().onHidden();
  });

  it("前回の内容が残る間は印で隠れ、対象の画像が表示されると印は消える", async () => {
    reuse().open({ href: PHOTO_B, previewImage: null });
    await wait(500);
    expect(cover()?.getAttribute("role")).toBe("status");
    expect(cover()?.textContent).toBe("読み込み中");

    addImage("b.jpg");
    await wait(50);
    expect(cover()).toBeNull();
  });

  it("切り替えた時点で印が無くても出し直す", () => {
    cover()?.remove();

    reuse().open({ href: PHOTO_B, previewImage: null });

    expect(cover()).not.toBeNull();
  });

  it("ページ内の移動で対象のパスへ切り替える", () => {
    const popped = vi.fn(() => location.pathname);
    window.addEventListener("popstate", popped, { once: true });

    reuse().open({ href: PHOTO_B, previewImage: null });

    expect(popped).toHaveReturnedWith("/user/status/2/photo/1");
    expect(window.__mcxTargetHref).toBe(PHOTO_B);
  });

  it("前回と同じ要素でも中身が差し替われば印は消える", async () => {
    const image = document.querySelector("img") as HTMLImageElement;
    reuse().open({ href: PHOTO_B, previewImage: null });
    setSource(image, "b.jpg");
    await wait(50);

    expect(cover()).toBeNull();
  });

  it("読み込みが終わっていない画像や小さい画像では印は消えない", async () => {
    reuse().open({ href: PHOTO_B, previewImage: null });
    addImage("b.jpg", { loaded: false });
    addImage("icon.jpg", { width: 250, height: 250 });
    await wait(500);

    expect(cover()).not.toBeNull();
  });

  it("幅が狭い縦長の画像でも、表示されると印は消える", async () => {
    reuse().open({ href: PHOTO_B, previewImage: null });
    addImage("b.jpg", { width: 180, height: 700 });
    await wait(100);

    expect(cover()).toBeNull();
  });

  it("画面の外にあった隣の画像が表示されると印は消える", async () => {
    const neighbor = addImage("a2.jpg", { left: 2000 });
    reuse().open({
      href: "https://x.com/user/status/1/photo/2",
      previewImage: null,
    });
    await wait(500);
    expect(cover()).not.toBeNull();

    place(neighbor, 600);
    await wait(50);
    expect(cover()).toBeNull();
  });

  it("前回と同じ対象を開いた場合は残っている内容で印が消える", async () => {
    reuse().open({ href: PHOTO_A, previewImage: null });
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

    reuse().open({ href: VIDEO_B, previewImage: null });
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

    reuse().open({ href: VIDEO_B, previewImage: null });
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

    reuse().open({ href: VIDEO_B, previewImage: null });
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

    reuse().open({ href: PHOTO_B, previewImage: null });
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
    reuse().open({ href: PHOTO_B, previewImage: null });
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
    reuse().open({ href: PHOTO_B, previewImage: null });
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
    reuse().open({ href: PHOTO_A, previewImage: null });
    reuse().open({ href: PHOTO_B, previewImage: null });
    await wait(9000);

    expect(reload).not.toHaveBeenCalled();
  });
});

describe("読み込み直した後は前回ではなく今回の画像・動画を開く", () => {
  it("画像 A で作られたページが読み込み直されると画像 B が対象になる", async () => {
    await loadPage(PHOTO_A);
    reuse().open({ href: PHOTO_B, previewImage: null });
    reuse().onHidden();
    reuse().open({ href: PHOTO_B, previewImage: null });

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

describe("クリックした画像の先出し", () => {
  let images: HTMLImageElement[];

  beforeEach(() => {
    // 覆いは body の外に付くので、前のテストの分を取り除く
    cover()?.remove();
    images = [];
    // jsdom は画像を取得しないため、作られた画像を控えて読み込みの結果をテストから起こす
    vi.stubGlobal("Image", function () {
      const image = document.createElement("img");
      images.push(image);
      return image;
    });
  });

  const preview = () => cover()?.querySelector("img") ?? null;
  const loadImage = (index = images.length - 1) =>
    images[index].dispatchEvent(new Event("load"));
  const failImage = () =>
    images[images.length - 1].dispatchEvent(new Event("error"));

  async function openFresh(
    image: string,
    href: string = PHOTO_A,
  ): Promise<void> {
    window.__mcxPopupPreviewImage = image;
    await loadPage(href);
  }

  async function keptPage(): Promise<void> {
    await loadPage(PHOTO_A);
    addImage("a.jpg");
    reuse().onHidden();
  }

  function click(element: Element): MouseEvent {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event;
  }

  it("新しく開いたポップアップで画像が先に表示される", async () => {
    await openFresh(PREVIEW_A);
    // 読み込みが終わるまでは X の画面を覆わない
    expect(cover()).toBeNull();
    expect(window.__mcxPopupPreviewImage).toBeUndefined();

    loadImage();

    expect(preview()?.getAttribute("src")).toBe(PREVIEW_A);
    expect(preview()?.getAttribute("alt")).toBe("");
    expect(preview()?.draggable).toBe(false);
    expect(cover()?.getAttribute("role")).toBe("status");
    expect(cover()?.textContent).toBe("読み込み中");
  });

  it("使い回したポップアップで画像が先に表示される", async () => {
    await keptPage();

    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_B });
    // 読み込みを待たずに前回の内容を覆う
    expect(cover()).not.toBeNull();
    expect(preview()).toBeNull();
    loadImage();

    expect(preview()?.getAttribute("src")).toBe(PREVIEW_B);
    expect(cover()?.textContent).toBe("読み込み中");
  });

  it("ページの準備前に開いても準備後に画像が表示される", async () => {
    const root = vi
      .spyOn(document, "documentElement", "get")
      .mockReturnValue(null as unknown as HTMLElement);
    await openFresh(PREVIEW_A);
    loadImage();
    await wait(100);
    expect(cover()).toBeNull();

    root.mockRestore();
    await wait(50);

    expect(preview()?.getAttribute("src")).toBe(PREVIEW_A);
  });

  it("ページの本文ができると覆いの背景色を合わせる", async () => {
    await openFresh(PREVIEW_A);
    loadImage();
    expect(cover()?.style.backgroundColor).toBe("rgb(0, 0, 0)");

    document.body.style.backgroundColor = "rgb(21, 32, 43)";
    await wait(50);

    expect(cover()?.style.backgroundColor).toBe("rgb(21, 32, 43)");
    document.body.style.backgroundColor = "";
  });

  it.each([
    ["画像", () => addImage("a.jpg")],
    ["縦長の画像", () => addImage("a.jpg", { width: 180, height: 700 })],
    ["動画の静止画", () => addVideo("a.mp4", { readyState: 2 })],
  ])("対象が表示されると先出しが終わる（%s）", async (_name, showTarget) => {
    await openFresh(PREVIEW_A);
    loadImage();
    await wait(500);
    expect(preview()).not.toBeNull();

    showTarget();
    await wait(50);
    expect(cover()).toBeNull();

    await wait(20000);
    expect(reload).not.toHaveBeenCalled();
  });

  it("画像を読み込めた時点で対象が表示されていれば、覆わない", async () => {
    await openFresh(PREVIEW_A);
    addImage("a.jpg");

    loadImage();

    expect(cover()).toBeNull();
  });

  it("対象が表示された後に画像を読み込めても、覆わない", async () => {
    await openFresh(PREVIEW_A);
    const target = addImage("a.jpg");
    await wait(50);
    target.remove();

    loadImage();
    await wait(100);

    expect(cover()).toBeNull();
  });

  it("先出しした画像をクリックすると X の画面が見える", async () => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_B });
    loadImage();
    const reachedDocument = vi.fn();
    document.addEventListener("click", reachedDocument);

    const event = click(preview() as HTMLImageElement);

    expect(cover()).toBeNull();
    expect(event.defaultPrevented).toBe(true);
    expect(reachedDocument).not.toHaveBeenCalled();
    await wait(20000);
    expect(reload).not.toHaveBeenCalled();
  });

  it("画像の無い印だけの覆いはクリックしても消えない", async () => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: null });

    click(cover() as HTMLElement);

    expect(cover()).not.toBeNull();
    await wait(10000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("新しく開いたポップアップは 10 秒で先出しを終え、読み込み直さない", async () => {
    await openFresh(PREVIEW_A);
    loadImage();
    await wait(9999);
    expect(preview()).not.toBeNull();

    await wait(1);

    expect(cover()).toBeNull();
    await wait(20000);
    expect(reload).not.toHaveBeenCalled();
  });

  it("10 秒を過ぎてから画像を読み込めても、覆わない", async () => {
    await openFresh(PREVIEW_A);
    await wait(10000);

    loadImage();
    await wait(100);

    expect(cover()).toBeNull();
  });

  it("使い回したポップアップは 10 秒で先出しを終え、読み込み直す", async () => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_B });
    loadImage();

    await wait(10000);

    expect(cover()).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("閉じた後に別の対象を開いても前回の画像は見えない", async () => {
    await openFresh(PREVIEW_A);
    loadImage();

    reuse().onHidden();
    expect(preview()).toBeNull();
    reuse().open({ href: PHOTO_B, previewImage: null });

    expect(preview()).toBeNull();
    expect(cover()?.textContent).toBe("読み込み中");
  });

  it.each([
    ["閉じる", () => reuse().onHidden()],
    ["開き直す", () => reuse().open({ href: PHOTO_B, previewImage: null })],
  ])("読み込み中に%sと、前の画像は後から出ない", async (_name, cancel) => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_A });

    cancel();
    loadImage();
    await wait(100);

    expect(preview()).toBeNull();
  });

  it("開き直しに画像があっても、読み込めるまで前の画像は残らない", async () => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_A });
    loadImage();

    reuse().open({ href: PHOTO_A, previewImage: PREVIEW_B });

    expect(preview()).toBeNull();
    loadImage();
    expect(cover()?.querySelectorAll("img")).toHaveLength(1);
    expect(preview()?.getAttribute("src")).toBe(PREVIEW_B);
  });

  it("読み込み直されても先出しした画像は再び表示されない", async () => {
    await openFresh(PREVIEW_A);
    loadImage();
    document.getElementById("mcx-popup-reuse-cover")?.remove();

    // 読み込み直すと起動スクリプトは同じ画像を再び渡す
    await openFresh(PREVIEW_A);

    expect(images).toHaveLength(1);
    expect(window.__mcxPopupPreviewImage).toBeUndefined();
    expect(cover()).toBeNull();
  });

  it("使い回したポップアップが読み込み直されても、起動時の画像は表示しない", async () => {
    await loadPage(PHOTO_A);
    reuse().open({ href: PHOTO_B, previewImage: null });

    await openFresh(PREVIEW_A);

    expect(images).toHaveLength(0);
  });

  it("X 以外のページでは先出ししない", async () => {
    vi.stubGlobal("location", new URL("https://example.com/"));

    await openFresh(PREVIEW_A);

    expect(images).toHaveLength(0);
    expect(window.__mcxPopupPreviewImage).toBeUndefined();
  });

  it("新しく開いた場合に画像の取得に失敗すると X の画面がそのまま見える", async () => {
    await openFresh(PREVIEW_A);
    expect(images).toHaveLength(1);

    failImage();
    await wait(500);

    expect(cover()).toBeNull();
  });

  it("使い回した場合に画像の取得に失敗すると読み込み中の印だけが表示される", async () => {
    await keptPage();
    reuse().open({ href: PHOTO_B, previewImage: PREVIEW_B });

    failImage();
    await wait(500);

    expect(preview()).toBeNull();
    expect(cover()?.textContent).toBe("読み込み中");
  });

  it("先出しする画像を渡されなければ（Linux 以外など）先出ししない", async () => {
    await loadPage(PHOTO_A);
    await wait(500);

    expect(images).toHaveLength(0);
    expect(cover()).toBeNull();
  });
});
