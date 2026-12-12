// 拡大表示ウィンドウのページが、指示された中身を表示し、結果を document.title で返すことを検証する。
// jsdom は画像や動画を読み込まないため、読み込みの結果はイベントを発火して再現する。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { McxPreviewPagePayload } from "./media_preview_page";

const THUMBNAIL = "https://pbs.twimg.com/media/a?format=jpg&name=small";
const LARGE = "https://pbs.twimg.com/media/a?format=jpg&name=large";
const MP4 = "https://video.twimg.com/tweet_video/a.mp4";
const LABELS = {
  loading: "読み込み中",
  loadFailed: "読み込めませんでした",
  playFailed: "再生できません",
};

const playMock = vi.fn<() => Promise<void>>();
const pauseMock = vi.fn();
const loadMock = vi.fn();
let titles: string[] = [];

function payload(
  overrides: Partial<McxPreviewPagePayload> = {},
): McxPreviewPagePayload {
  return {
    generation: 1,
    kind: "photo",
    thumbnailUrl: THUMBNAIL,
    sourceUrl: LARGE,
    labels: LABELS,
    sound: true,
    ...overrides,
  };
}

function videoPayload(
  overrides: Partial<McxPreviewPagePayload> = {},
): McxPreviewPagePayload {
  return payload({ kind: "video", sourceUrl: MP4, ...overrides });
}

function render(value: McxPreviewPagePayload): void {
  window.__mcxPreviewPage?.render(value);
}

function images(): HTMLImageElement[] {
  return Array.from(document.querySelectorAll("img"));
}

function imageOf(src: string): HTMLImageElement {
  const found = images().find((img) => img.getAttribute("src") === src);
  if (!found) throw new Error(`画像がありません: ${src}`);
  return found;
}

function video(): HTMLVideoElement {
  const found = document.querySelector("video");
  if (!found) throw new Error("動画がありません");
  return found;
}

/** 利用者に見えている画像と動画。 */
function visibleMedia(): Element[] {
  return Array.from(document.querySelectorAll("img, video")).filter(
    (element) =>
      !(element as HTMLElement).hidden &&
      !element.classList.contains("mcx-preview-pending"),
  );
}

function spinner(): HTMLElement | null {
  return document.querySelector('[role="status"]');
}

function message(): string | null {
  return document.querySelector(".mcx-preview-message")?.textContent ?? null;
}

function loadImage(img: HTMLImageElement, width: number, height: number): void {
  Object.defineProperty(img, "naturalWidth", { value: width });
  Object.defineProperty(img, "naturalHeight", { value: height });
  img.dispatchEvent(new Event("load"));
}

function startPlaying(
  element: HTMLVideoElement,
  width: number,
  height: number,
): void {
  Object.defineProperty(element, "videoWidth", { value: width });
  Object.defineProperty(element, "videoHeight", { value: height });
  element.dispatchEvent(new Event("playing"));
}

function fail(element: Element): void {
  element.dispatchEvent(new Event("error"));
}

/** 本体への通知（世代・起きた出来事・サムネイルの画素数・本体の画素数）。連番と可視状態は除く。 */
function notices(): string[] {
  return titles.map((title) => title.split(":").slice(1, 7).join(":"));
}

/** 最後の通知で伝えた、起きた出来事。 */
function latestEvents(): string[] {
  return (titles[titles.length - 1]?.split(":")[2] ?? "").split("+");
}

describe("inject/media_preview_page", () => {
  beforeEach(async () => {
    document.body.innerHTML = "";
    titles = [];
    playMock.mockReset().mockResolvedValue(undefined);
    pauseMock.mockReset();
    loadMock.mockReset();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(playMock);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pauseMock);
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(loadMock);
    vi.spyOn(document, "title", "set").mockImplementation((title) => {
      titles.push(title);
    });
    vi.resetModules();
    await import("./media_preview_page");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.__mcxPreviewPage;
  });

  it("起動すると準備ができたことを世代0で知らせる", () => {
    expect(titles).toEqual([
      `mcx:0:ready:0:0:0:0:0:${document.visibilityState}`,
    ]);
  });

  describe("先にサムネイルが拡大され高解像度が読めたら差し替わる", () => {
    it("まずサムネイルを読み込み中の目印とともに表示する", () => {
      render(payload());

      expect(visibleMedia()).toEqual([imageOf(THUMBNAIL)]);
      expect(spinner()?.getAttribute("aria-label")).toBe("読み込み中");

      loadImage(imageOf(THUMBNAIL), 680, 453);

      expect(notices()).toContain("1:thumb:680:453:0:0");
      expect(spinner()).not.toBeNull();
    });

    it("高解像度の画像が読めた時点で差し替わり目印は消える", () => {
      render(payload());
      loadImage(imageOf(THUMBNAIL), 680, 453);

      loadImage(imageOf(LARGE), 2048, 1365);

      expect(visibleMedia()).toEqual([imageOf(LARGE)]);
      expect(spinner()).toBeNull();
      expect(message()).toBeNull();
      expect(notices()).toContain("1:thumb+full:680:453:2048:1365");
    });
  });

  it("高解像度の画像の読み込みに失敗するとサムネイルのままになる", () => {
    render(payload());
    loadImage(imageOf(THUMBNAIL), 680, 453);

    fail(imageOf(LARGE));

    expect(visibleMedia()).toEqual([imageOf(THUMBNAIL)]);
    expect(spinner()).toBeNull();
    expect(message()).toBe("読み込めませんでした");
    expect(notices()).toContain("1:thumb+fullError:680:453:0:0");
  });

  it("サムネイルが表示できない場合は画像を隠して本体へ知らせる", () => {
    render(payload());

    fail(imageOf(THUMBNAIL));

    expect(imageOf(THUMBNAIL).hidden).toBe(true);
    expect(notices()).toContain("1:thumbError:0:0:0:0");
  });

  describe("再生できない動画はサムネイルの拡大表示のままになる", () => {
    function expectThumbnailWithPlayFailure(): void {
      expect(visibleMedia()).toEqual([imageOf(THUMBNAIL)]);
      expect(document.querySelector("video")).toBeNull();
      expect(spinner()).toBeNull();
      expect(message()).toBe("再生できません");
      expect(
        notices().filter((n) => n.split(":")[1].includes("playError")),
      ).toHaveLength(1);
    }

    it("再生用データを取得できない", () => {
      render(videoPayload({ sourceUrl: null }));

      expectThumbnailWithPlayFailure();
    });

    it("取得できるが再生に失敗する（読み込みの失敗）", () => {
      render(videoPayload());

      fail(video());

      expectThumbnailWithPlayFailure();
    });

    it("取得できるが再生に失敗する（再生の開始が拒否され、無音でも再生し直さない）", async () => {
      playMock.mockRejectedValue(new DOMException("denied", "NotAllowedError"));

      render(videoPayload());
      const element = video();
      await vi.waitFor(() => expect(message()).not.toBeNull());

      expectThumbnailWithPlayFailure();
      expect(element.muted).toBe(false);
      expect(playMock).toHaveBeenCalledTimes(1);
    });

    it("再生が始まった後に失敗した場合もサムネイルの表示へ戻る", () => {
      render(videoPayload());
      startPlaying(video(), 1280, 720);

      fail(video());

      expectThumbnailWithPlayFailure();
    });
  });

  describe("動画とGIFの再生", () => {
    it("動画は音ありで繰り返し自動再生する", () => {
      render(videoPayload());

      expect(video().muted).toBe(false);
      expect(video().loop).toBe(true);
      expect(video().autoplay).toBe(true);
      expect(video().getAttribute("src")).toBe(MP4);
      expect(playMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["video", true, false],
      ["video", false, true],
      ["gif", true, true],
      ["gif", false, true],
    ] as const)(
      "%s は音の設定が %s のとき muted が %s になる",
      (kind, sound, muted) => {
        render(videoPayload({ kind, sound }));

        expect(video().muted).toBe(muted);
        expect(video().loop).toBe(true);
        expect(video().autoplay).toBe(true);
      },
    );

    it("音なしの動画もミュートで再生が始まれば読み込み中の表示を消して再生開始を一度だけ知らせる", () => {
      render(videoPayload({ sound: false }));
      expect(spinner()).not.toBeNull();

      startPlaying(video(), 1280, 720);
      video().dispatchEvent(new Event("playing"));

      expect(spinner()).toBeNull();
      expect(visibleMedia()).toEqual([video()]);
      expect(notices().filter((n) => n.startsWith("1:playing"))).toEqual([
        "1:playing:0:0:1280:720",
      ]);
    });

    it("GIFは無音で繰り返し再生する", () => {
      render(videoPayload({ kind: "gif" }));

      expect(video().muted).toBe(true);
      expect(video().loop).toBe(true);
    });

    it("再生が始まるまではサムネイルを見せ、始まったら動画に替えて一度だけ知らせる", () => {
      render(videoPayload());
      expect(visibleMedia()).toEqual([imageOf(THUMBNAIL)]);
      expect(spinner()).not.toBeNull();

      startPlaying(video(), 1280, 720);
      video().dispatchEvent(new Event("playing"));

      expect(visibleMedia()).toEqual([video()]);
      expect(spinner()).toBeNull();
      expect(notices().filter((n) => n.startsWith("1:playing"))).toEqual([
        "1:playing:0:0:1280:720",
      ]);
    });
  });

  it("同じ世代の指示を受け直しても再生をやり直さない", () => {
    render(videoPayload());
    const element = video();

    render(videoPayload());

    expect(video()).toBe(element);
    expect(playMock).toHaveBeenCalledTimes(1);
  });

  it("消すと中身が無くなり音が止まる", () => {
    render(videoPayload());
    const element = video();

    window.__mcxPreviewPage?.clear();

    expect(document.body.children).toHaveLength(0);
    expect(pauseMock).toHaveBeenCalled();
    expect(element.hasAttribute("src")).toBe(false);
    expect(loadMock).toHaveBeenCalled();
  });

  it("消した後は同じ世代の指示でも描き直す", () => {
    render(payload());
    window.__mcxPreviewPage?.clear();

    render(payload());

    expect(images()).toHaveLength(2);
  });

  it("次の中身に替えた後は前の中身の遅れた出来事を知らせない", async () => {
    let rejectPlay: (reason: unknown) => void = () => {};
    playMock.mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        rejectPlay = reject;
      }),
    );
    render(videoPayload());
    const oldVideo = video();
    const oldThumbnail = imageOf(THUMBNAIL);
    render(videoPayload({ generation: 2 }));
    expect(pauseMock).toHaveBeenCalled();
    titles = [];

    loadImage(oldThumbnail, 10, 10);
    fail(oldThumbnail);
    startPlaying(oldVideo, 10, 10);
    fail(oldVideo);
    rejectPlay(new DOMException("aborted", "AbortError"));
    await Promise.resolve();
    await Promise.resolve();

    expect(titles).toEqual([]);
    expect(message()).toBeNull();
  });

  it("文言はHTMLとして解釈せず文字のまま表示する", () => {
    render(
      payload({
        labels: { ...LABELS, loadFailed: '<img src=x onerror="alert(1)">' },
      }),
    );

    fail(imageOf(LARGE));

    expect(message()).toBe('<img src=x onerror="alert(1)">');
    expect(images()).toHaveLength(1);
  });

  describe("通知の途中が読まれなくても最新の通知だけで状況が分かる", () => {
    it("通知にはその拡大表示でそれまでに起きたことが起きた順にすべて含まれる", () => {
      render(videoPayload());
      loadImage(imageOf(THUMBNAIL), 680, 453);
      startPlaying(video(), 1280, 720);
      fail(video());

      expect(latestEvents()).toEqual(["thumb", "playing", "playError"]);
      expect(notices()[notices().length - 1]).toBe(
        "1:thumb+playing+playError:680:453:1280:720",
      );
    });

    it("同じ出来事が重ねて起きても通知の出来事は増えない", () => {
      render(payload());
      loadImage(imageOf(THUMBNAIL), 680, 453);

      imageOf(THUMBNAIL).dispatchEvent(new Event("load"));

      expect(latestEvents()).toEqual(["thumb"]);
    });

    it("次の拡大表示の通知には前の拡大表示の出来事を含めない", () => {
      render(payload());
      loadImage(imageOf(THUMBNAIL), 680, 453);

      render(payload({ generation: 2 }));
      fail(imageOf(LARGE));

      expect(notices()[notices().length - 1]).toBe("2:fullError:0:0:0:0");
    });
  });

  it("同じ内容の通知でもタイトルが毎回変わる", () => {
    render(payload());
    loadImage(imageOf(THUMBNAIL), 10, 10);
    imageOf(THUMBNAIL).dispatchEvent(new Event("load"));

    expect(new Set(titles).size).toBe(titles.length);
    expect(titles.length).toBeGreaterThanOrEqual(3);
  });
});
