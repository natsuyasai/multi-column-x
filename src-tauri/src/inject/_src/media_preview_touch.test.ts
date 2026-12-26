// Android の長押しによる拡大表示の配線を検証する。重ね表示はネイティブが描くため、
// ページの側はブリッジへの要求と、ネイティブから呼ばれる操作で確かめる。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "./x_dom";
import {
  CARD_THUMBNAIL,
  GIF_THUMBNAIL,
  HLS_ONLY,
  MP4_HIGH,
  PHOTO_THUMBNAIL,
  VIDEO_THUMBNAIL,
  androidVideo,
  article,
  attachFiber,
  element,
  imageParts,
  linkCard,
  makePlayable,
  mediaTabItem,
  photo,
  playingVideo,
  postAndroidVideo,
  postPhoto,
  postPlayingVideo,
  postVideo,
  quoted,
  testid,
  tweetMedia,
  videoViewer,
} from "./media_preview_test_dom";
import {
  disposeMediaPreview,
  invokeMock,
  placeUnderPointer,
  resetScreen,
  trackListeners,
  wait,
} from "./media_preview_test_harness";

const createdObservers = new Set<MutationObserver>();
const OriginalMutationObserver = globalThis.MutationObserver;

// inject の監視はテストをまたいで残るため、作られた監視を追跡して止める
class TrackingMutationObserver extends OriginalMutationObserver {
  constructor(callback: MutationCallback) {
    super(callback);
    createdObservers.add(this);
  }
}
vi.stubGlobal("MutationObserver", TrackingMutationObserver);

const previewBridge = vi.fn<(message: string) => void>();
const popupBridge = vi.fn<(message: string) => void>();
const downloadBridge = vi.fn<(message: string) => void>();

interface PreviewRequest {
  requestId: number;
  mode: string;
  kind: string;
  thumbnailUrl: string;
  sourceUrl: string | null;
  downloadPayload: string | null;
  popupUrl: string | null;
}

/** ネイティブへ送った拡大表示の要求。 */
function previewRequests(): PreviewRequest[] {
  return previewBridge.mock.calls.map(([message]) => {
    const envelope = JSON.parse(message) as { type: string; payload: string };
    expect(envelope.type).toBe("openMediaPreview");
    return JSON.parse(envelope.payload) as PreviewRequest;
  });
}

interface LoadOptions {
  config?: Partial<MultiColumnXConfig>;
  /** 拡大表示のほかに読み込む inject（連結の順に指定する） */
  scripts?: (
    | "i18n"
    | "auto_reload"
    | "blur_image"
    | "image_popup"
    | "video_long_press_menu"
  )[];
  multiColumn?: boolean;
  bridge?: boolean;
}

const SCRIPTS = {
  i18n: () => import("./i18n"),
  auto_reload: () => import("./auto_reload"),
  blur_image: () => import("./blur_image"),
  image_popup: () => import("./image_popup"),
  video_long_press_menu: () => import("./video_long_press_menu"),
};

async function load(options: LoadOptions = {}): Promise<void> {
  window.__multiColumnXConfig = {
    mediaPreviewEnabled: true,
    mediaPopupRequiresMultiColumn: true,
    imagePopupEnabled: true,
    videoPopupEnabled: true,
    ...options.config,
  } as MultiColumnXConfig;
  window.__mcxMultiColumnActive = options.multiColumn ?? false;
  window.__mcxMediaPopupBridge = { postMessage: popupBridge };
  window.__mcxVideoDownloadBridge = { postMessage: downloadBridge };
  if (options.bridge ?? true) {
    window.__mcxMediaPreviewBridge = { postMessage: previewBridge };
  }
  vi.resetModules();
  for (const name of options.scripts ?? []) await SCRIPTS[name]();
  await import("./media_preview");
}

interface Point {
  x: number;
  y: number;
}

function touch(
  type: string,
  target: Element,
  points: Point[] = [{ x: 150, y: 150 }],
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: points.map((p) => ({ clientX: p.x, clientY: p.y })),
  });
  target.dispatchEvent(event);
  return event;
}

function dispatch(
  type: string,
  target: Element,
  init: MouseEventInit = {},
): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/** 指を置いたまま、端末の長押しの時間がたって contextmenu が出る。 */
async function pressAndHold(target: Element): Promise<MouseEvent> {
  touch("touchstart", target);
  await wait(500);
  return dispatch("contextmenu", target);
}

/** 長押しして指を離す。長押しが成立した後は click が出ない。 */
async function longPress(target: Element): Promise<MouseEvent> {
  const event = await pressAndHold(target);
  await wait(400);
  touch("touchend", target, []);
  return event;
}

/** 短いタップ。touchend の後に click が出る。 */
async function tap(target: Element): Promise<MouseEvent> {
  touch("touchstart", target);
  await wait(100);
  touch("touchend", target, []);
  return dispatch("click", target);
}

function videoMenu(): HTMLElement | null {
  return document.querySelector("#tv-video-long-press-menu");
}

function onlyRequest(): PreviewRequest {
  const requests = previewRequests();
  expect(requests).toHaveLength(1);
  return requests[0];
}

function api(): McxMediaPreviewTouchApi {
  const touchApi = window.__mcxMediaPreviewTouch;
  if (!touchApi) throw new Error("長押しの拡大表示が読み込まれていません");
  return touchApi;
}

let removeListeners: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  videoMenu()?.remove();
  previewBridge.mockClear();
  popupBridge.mockClear();
  downloadBridge.mockClear();
  resetScreen();
  removeListeners = trackListeners();
});

afterEach(() => {
  window.__multiColumnX?.disposeAutoReloadWatchers?.();
  disposeMediaPreview();
  removeListeners();
  createdObservers.forEach((observer) => observer.disconnect());
  createdObservers.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
  videoMenu()?.remove();
  delete window.__mcxMediaPopupBridge;
  delete window.__mcxVideoDownloadBridge;
  delete window.__mcxMultiColumnActive;
});

describe("拡大表示がOFFのときは長押ししても拡大表示と追加の項目が出ない", () => {
  const OFF: LoadOptions = {
    config: { mediaPreviewEnabled: false },
    scripts: ["i18n", "video_long_press_menu"],
    multiColumn: true,
  };

  it("画像", async () => {
    const { image } = postPhoto();
    await load(OFF);

    const event = await longPress(image);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("動画のサムネイル", async () => {
    const { image } = postAndroidVideo();
    await load(OFF);

    await longPress(image);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()).toBeNull();
  });

  it("再生中の動画", async () => {
    const { surface } = postPlayingVideo();
    await load(OFF);

    await longPress(surface);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()?.textContent).toContain("動画をダウンロード");
    expect(videoMenu()?.textContent).not.toContain("拡大表示");
  });
});

describe("画像を長押しすると画面全体の拡大表示が出て指を離しても残る", () => {
  it("拡大表示を1回だけ要求し、ポップアップは開かず取り消しも送らない", async () => {
    const { image } = postPhoto();
    await load({
      scripts: ["blur_image", "image_popup", "video_long_press_menu"],
      multiColumn: true,
    });

    const event = await longPress(image);
    api().onShown(onlyRequest().requestId);
    await wait(2000);

    const request = onlyRequest();
    expect(request).toMatchObject({
      mode: "preview",
      kind: "photo",
      thumbnailUrl: PHOTO_THUMBNAIL,
      sourceUrl: "https://pbs.twimg.com/media/PhotoA?format=jpg&name=large",
      downloadPayload: null,
      popupUrl: null,
    });
    expect(request.requestId).toBeGreaterThan(0);
    expect(event.defaultPrevented).toBe(true);
    expect(popupBridge).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("要求の番号は要求のたびに大きくなる", async () => {
    const { image } = postPhoto();
    await load();

    await longPress(image);
    await longPress(image);

    const [first, second] = previewRequests();
    expect(second.requestId).toBeGreaterThan(first.requestId);
  });

  it("押した要素が再描画で外れた場合は同じ位置の要素を拡大する", async () => {
    const before = postPhoto();
    await load();
    touch("touchstart", before.image);
    await wait(500);
    before.link.closest("article")?.remove();
    const after = postPhoto("https://pbs.twimg.com/media/PhotoB?format=jpg");
    placeUnderPointer(after.image);

    dispatch("contextmenu", document.body);

    expect(onlyRequest().thumbnailUrl).toBe(
      "https://pbs.twimg.com/media/PhotoB?format=jpg",
    );
  });

  it("押した要素が外れて同じ位置に対象が無ければ要求しない", async () => {
    const before = postPhoto();
    await load();
    touch("touchstart", before.image);
    await wait(500);
    before.link.closest("article")?.remove();

    dispatch("contextmenu", document.body);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("長押しの候補の間はドラッグと選択を抑え、指を離した後は抑えない", async () => {
    const { image } = postPhoto();
    const text = element("span");
    document.body.append(text);
    await load();

    touch("touchstart", image);

    expect(dispatch("dragstart", image).defaultPrevented).toBe(true);
    expect(dispatch("selectstart", image).defaultPrevented).toBe(true);
    touch("touchcancel", image, []);
    expect(dispatch("dragstart", image).defaultPrevented).toBe(false);
    touch("touchstart", text);
    expect(dispatch("selectstart", text).defaultPrevented).toBe(false);
  });

  it("指を置いていないcontextmenu（マウスの右クリック）は抑えない", async () => {
    const { surface } = postPlayingVideo();
    await load({ scripts: ["video_long_press_menu"] });

    dispatch("contextmenu", surface);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()).not.toBeNull();
  });

  it("ブリッジが無ければ何も横取りしない", async () => {
    const { surface } = postPlayingVideo();
    await load({ bridge: false, scripts: ["video_long_press_menu"] });

    await longPress(surface);

    expect(videoMenu()).not.toBeNull();
    expect(window.__mcxMediaPreviewHold).not.toBe(true);
  });
});

describe("ぼかしがかかった画像はぼかしなしで拡大される", () => {
  it("要求は元の画像を指し、カラムの画像のぼかしは残る", async () => {
    const { image, background } = postPhoto();
    await load({
      config: { blurImageEnabled: true, blurImageAmount: "10px" },
      scripts: ["blur_image", "image_popup"],
      multiColumn: true,
    });
    expect(background.style.filter).toContain("blur(");

    touch("touchstart", image);
    await wait(500);
    dispatch("dragstart", image);
    dispatch("contextmenu", image);
    touch("touchcancel", image, []);
    await wait(1000);

    expect(onlyRequest()).toMatchObject({
      mode: "preview",
      sourceUrl: "https://pbs.twimg.com/media/PhotoA?format=jpg&name=large",
    });
    expect(background.style.filter).toContain("blur(");
    expect(popupBridge).not.toHaveBeenCalled();
  });
});

describe("長押し中に指が10pxを超えて動くと何も出ない", () => {
  it.each([
    ["画像", () => postPhoto().image],
    ["動画", () => postPlayingVideo().surface],
  ])("%s", async (_name, create) => {
    const target = create();
    await load({ scripts: ["video_long_press_menu"] });

    touch("touchstart", target);
    touch("touchmove", target, [{ x: 150, y: 161 }]);
    await wait(500);
    const event = dispatch("contextmenu", target);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()).toBeNull();
    expect(event.defaultPrevented).toBe(true);
  });

  it("10px以内の揺れでは出る", async () => {
    const { image } = postPhoto();
    await load();

    touch("touchstart", image);
    touch("touchmove", image, [{ x: 150, y: 160 }]);
    await wait(500);
    dispatch("contextmenu", image);

    expect(previewRequests()).toHaveLength(1);
  });
});

describe("長押しではない触れ方では何も出ない", () => {
  it("勢いのついたスクロールを止める操作", async () => {
    const { image } = postPhoto();
    await load();

    image.dispatchEvent(new Event("scroll"));
    await wait(15);
    await longPress(image);

    expect(previewBridge).not.toHaveBeenCalled();
  });

  it("スクロールが止まってから時間がたてば出る", async () => {
    const { image } = postPhoto();
    await load();

    image.dispatchEvent(new Event("scroll"));
    await wait(150);
    await longPress(image);

    expect(previewRequests()).toHaveLength(1);
  });

  it.each([
    [
      "2本の指を同時に置く",
      (target: Element) => {
        touch("touchstart", target, [
          { x: 150, y: 150 },
          { x: 200, y: 150 },
        ]);
      },
    ],
    [
      "2本目の指を後から置く",
      (target: Element) => {
        touch("touchstart", target);
        touch("touchstart", document.body, [
          { x: 150, y: 150 },
          { x: 10, y: 10 },
        ]);
      },
    ],
  ])("2本の指（%s）", async (_name, press) => {
    const { surface } = postPlayingVideo();
    await load({ scripts: ["video_long_press_menu"] });

    press(surface);
    await wait(500);
    dispatch("contextmenu", surface);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()).toBeNull();
  });
});

describe("短いタップは今までどおりの動作になる", () => {
  it("画像のタップは拡大表示を出さず、今までどおりポップアップを開く", async () => {
    const { image } = postPhoto();
    await load({ scripts: ["blur_image", "image_popup"], multiColumn: true });

    const click = await tap(image);

    // 画面遷移を止める preventDefault は image_popup がポップアップを開くために行う
    expect(popupBridge).toHaveBeenCalledTimes(1);
    expect(popupBridge.mock.calls[0][0]).toContain("openMediaPopup");
    expect(previewBridge).not.toHaveBeenCalled();
    expect(click.defaultPrevented).toBe(true);
  });

  it("ポップアップが無効な1列表示ではclickがそのままページに届く", async () => {
    const { image } = postPhoto();
    await load({ scripts: ["image_popup"], multiColumn: false });

    const click = await tap(image);

    expect(click.defaultPrevented).toBe(false);
    expect(previewBridge).not.toHaveBeenCalled();
  });
});

describe("動画やGIFを長押しすると拡大表示を含むメニューが出る", () => {
  it.each([
    ["再生前の動画のサムネイル", () => postAndroidVideo().image, "video"],
    ["再生中の動画", () => postPlayingVideo().surface, "video"],
    ["GIF", () => postVideo(GIF_THUMBNAIL).image, "gif"],
  ])("%s", async (_name, create, kind) => {
    const target = create();
    await load({
      scripts: ["image_popup", "video_long_press_menu"],
      multiColumn: true,
    });

    const event = await longPress(target);

    expect(onlyRequest()).toMatchObject({ mode: "menu", kind });
    expect(event.defaultPrevented).toBe(true);
    // ページの長押しメニューは出さない（メニューはネイティブが描く）
    expect(videoMenu()).toBeNull();
    expect(popupBridge).not.toHaveBeenCalled();
    expect(downloadBridge).not.toHaveBeenCalled();
  });
});

describe("ダウンロードとポップアップの項目は実行できる場合だけ出る", () => {
  const PAGE_URL = "https://x.com/user/status/1/video/1";

  function postVideoWithData(hasData: boolean): Element {
    const { image, interstitial } = postAndroidVideo();
    if (hasData) {
      attachFiber(interstitial, {
        31: {
          tweet: {
            ...tweetMedia("https://pbs.twimg.com/media/VideoB.jpg"),
            id_str: "123",
          },
        },
      });
    }
    return image;
  }

  it.each([
    ["再生用データと投稿が特定でき、複数列表示", true, true, PAGE_URL],
    ["再生用データと投稿が特定でき、1列表示", true, false, null],
    [
      "再生用データは取れないが投稿は特定でき、複数列表示",
      false,
      true,
      PAGE_URL,
    ],
    ["再生用データは取れず、1列表示", false, false, null],
  ])("%s", async (_name, hasData, multiColumn, popupUrl) => {
    const target = postVideoWithData(hasData);
    await load({ scripts: ["video_long_press_menu"], multiColumn });

    await longPress(target);

    const request = onlyRequest();
    expect(request.downloadPayload !== null).toBe(hasData);
    expect(request.popupUrl).toBe(popupUrl);
    expect(request.sourceUrl).toBe(hasData ? MP4_HIGH : null);
  });

  it("ダウンロードの内容はHLSを含むvariantsと投稿のidのファイル名である", async () => {
    const target = postVideoWithData(true);
    await load();

    await longPress(target);

    const payload = JSON.parse(onlyRequest().downloadPayload ?? "") as {
      variants: { contentType: string }[];
      suggestedFileName: string;
    };
    expect(payload.suggestedFileName).toBe("123");
    expect(payload.variants.map((v) => v.contentType)).toEqual([
      "application/x-mpegURL",
      "video/mp4",
      "video/mp4",
    ]);
  });

  it("HLS形式だけの動画は再生せずダウンロードだけできる", async () => {
    const { image, interstitial } = postAndroidVideo();
    attachFiber(interstitial, {
      31: {
        tweet: tweetMedia("https://pbs.twimg.com/media/VideoB.jpg", HLS_ONLY),
      },
    });
    await load();

    await longPress(image);

    expect(onlyRequest().sourceUrl).toBeNull();
    expect(onlyRequest().downloadPayload).not.toBeNull();
  });
});

describe("対象メディアは拡大表示できる", () => {
  it.each([
    ["投稿の画像", () => postPhoto().image, "photo", PHOTO_THUMBNAIL],
    [
      "投稿の動画",
      () => postAndroidVideo(VIDEO_THUMBNAIL).image,
      "video",
      VIDEO_THUMBNAIL,
    ],
    ["投稿のGIF", () => postVideo(GIF_THUMBNAIL).image, "gif", GIF_THUMBNAIL],
    [
      "引用投稿内の画像",
      () => {
        const created = photo();
        article(quoted(created.link));
        return created.image;
      },
      "photo",
      PHOTO_THUMBNAIL,
    ],
    [
      "引用投稿内の動画",
      () => {
        const created = androidVideo(VIDEO_THUMBNAIL);
        article(quoted(created.interstitial));
        return created.image;
      },
      "video",
      VIDEO_THUMBNAIL,
    ],
    [
      "プロフィールのメディアタブの画像",
      () => mediaTabItem().image,
      "photo",
      PHOTO_THUMBNAIL,
    ],
    [
      "リンクカードの画像部分",
      () => {
        const parts = imageParts(CARD_THUMBNAIL);
        linkCard(parts.box);
        return parts.image;
      },
      "photo",
      CARD_THUMBNAIL,
    ],
    [
      "リンクカードの動画部分",
      () => {
        const video = playingVideo(CARD_THUMBNAIL, { paused: true });
        linkCard(video.player);
        return video.surface;
      },
      "video",
      CARD_THUMBNAIL,
    ],
  ])("%s", async (_name, create, kind, thumbnailUrl) => {
    const target = create();
    await load();

    await longPress(target);

    expect(onlyRequest()).toMatchObject({ kind, thumbnailUrl });
  });
});

describe("対象外の画像は拡大表示しない", () => {
  it.each([
    [
      "アイコン画像",
      () => postPhoto("https://pbs.twimg.com/profile_images/1/a.jpg").image,
    ],
    [
      "プロフィールのヘッダー画像",
      () => postPhoto("https://pbs.twimg.com/profile_banners/1/2/x").image,
    ],
    [
      "絵文字",
      () => postPhoto("https://abs-0.twimg.com/emoji/v2/svg/1f600.svg").image,
    ],
    [
      "DM内の画像",
      () => {
        const created = photo();
        document.body.append(testid("DMDrawer", created.link));
        return created.image;
      },
    ],
    [
      "リストのバナー画像",
      () => postPhoto("https://pbs.twimg.com/list_banner_img/1/a").image,
    ],
    [
      "リンクカードの文字部分",
      () => linkCard(imageParts(CARD_THUMBNAIL).box).title,
    ],
    [
      "写真を開いた画面に表示中の画像",
      () => {
        const parts = imageParts(PHOTO_THUMBNAIL);
        document.body.append(
          testid("swipe-to-dismiss", testid("tweetPhoto", parts.box)),
        );
        return parts.image;
      },
    ],
    [
      "閲覧の警告で隠されているメディア",
      () => {
        const style = document.createElement("style");
        style.textContent = ".warning { filter: blur(30px); }";
        document.head.append(style);
        const created = photo();
        article(element("div", { class: "warning" }, created.link));
        return created.image;
      },
    ],
  ])("%s", async (_name, create) => {
    const target = create();
    await load();

    const event = await longPress(target);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("動画を開いた全画面の一覧の動画は今までどおりの長押しメニューになる", async () => {
    const video = playingVideo(VIDEO_THUMBNAIL, { paused: false });
    videoViewer(video.tweetPhoto);
    await load({ scripts: ["i18n", "video_long_press_menu"] });

    await longPress(video.surface);

    expect(previewBridge).not.toHaveBeenCalled();
    expect(videoMenu()?.textContent).toContain("動画をダウンロード");
  });
});

describe("複数枚の画像では操作した1枚だけが拡大される", () => {
  it("4枚の画像の2枚目を長押しすると2枚目だけを要求する", async () => {
    const photos = [1, 2, 3, 4].map((index) =>
      photo(
        `https://pbs.twimg.com/media/Photo${index}?format=jpg&name=small`,
        index,
      ),
    );
    article(...photos.map((created) => created.link));
    await load();

    await longPress(photos[1].image);

    expect(onlyRequest().thumbnailUrl).toBe(
      "https://pbs.twimg.com/media/Photo2?format=jpg&name=small",
    );
  });
});

describe("拡大表示で動画を再生するとカラムの同じ動画が一時停止し閉じると再開する", () => {
  it("再生中の通知で一時停止し、閉じた通知で再開する", async () => {
    const created = postPlayingVideo();
    const column = makePlayable(created.video, { muted: true });
    await load();
    await longPress(created.surface);
    const { requestId } = onlyRequest();
    api().onShown(requestId);
    expect(column.pause).not.toHaveBeenCalled();

    api().onPlaying(requestId);

    expect(created.video.paused).toBe(true);

    api().onClosed(requestId);

    expect(column.play).toHaveBeenCalledTimes(1);
    expect(created.video.paused).toBe(false);
  });

  it("別の要求の番号の通知では何もしない", async () => {
    const created = postPlayingVideo();
    const column = makePlayable(created.video, { muted: true });
    await load();
    await longPress(created.surface);
    const { requestId } = onlyRequest();
    api().onShown(requestId);

    api().onPlaying(requestId - 1);

    expect(column.pause).not.toHaveBeenCalled();
  });

  it("再生中の通知が重ねて届いても閉じると再開する", async () => {
    const created = postPlayingVideo();
    const column = makePlayable(created.video, { muted: true });
    await load();
    await longPress(created.surface);
    const { requestId } = onlyRequest();
    api().onShown(requestId);

    api().onPlaying(requestId);
    api().onPlaying(requestId);
    api().onClosed(requestId);

    expect(column.play).toHaveBeenCalledTimes(1);
    expect(created.video.paused).toBe(false);
  });

  it("続けて別の動画を長押しすると前に止めた動画を再開する", async () => {
    const first = postPlayingVideo();
    const column = makePlayable(first.video, { muted: true });
    const second = postAndroidVideo();
    await load();
    await longPress(first.surface);
    const firstId = previewRequests()[0].requestId;
    api().onShown(firstId);
    api().onPlaying(firstId);

    await longPress(second.image);
    api().onShown(previewRequests()[1].requestId);

    expect(column.play).toHaveBeenCalledTimes(1);
  });

  it("ポップアップで表示を選ぶとカラムの動画を止めたままにする", async () => {
    const created = postPlayingVideo();
    const column = makePlayable(created.video, { muted: true });
    await load();
    await longPress(created.surface);
    const { requestId } = onlyRequest();
    api().onShown(requestId);

    api().onPopupSelected(requestId);
    api().onClosed(requestId);

    expect(column.pause).toHaveBeenCalledTimes(1);
    expect(column.play).not.toHaveBeenCalled();
  });
});

describe("GIFの拡大表示ではカラムの音ありの動画は止まらない", () => {
  it("再生中の通知が届いても音ありの動画は再生されたままである", async () => {
    const loud = postPlayingVideo();
    const column = makePlayable(loud.video);
    const gif = postVideo(GIF_THUMBNAIL);
    await load();
    await longPress(gif.image);

    const { requestId } = onlyRequest();
    api().onShown(requestId);
    api().onPlaying(requestId);

    expect(column.pause).not.toHaveBeenCalled();
    expect(loud.video.paused).toBe(false);
  });
});

describe("停止していた動画は拡大表示を閉じても再生されない", () => {
  it("停止中の動画は停止したままである", async () => {
    const created = postPlayingVideo();
    const column = makePlayable(created.video, { paused: true });
    await load();
    await longPress(created.surface);
    const { requestId } = onlyRequest();
    api().onShown(requestId);

    api().onPlaying(requestId);
    api().onClosed(requestId);

    expect(column.play).not.toHaveBeenCalled();
    expect(created.video.paused).toBe(true);
  });
});

describe("拡大表示の再生中は同じカラムの音が出ているほかの動画が一時停止する", () => {
  it("別の音ありの動画は再生中だけ止まり、閉じると再開する", async () => {
    const loud = postPlayingVideo();
    const column = makePlayable(loud.video);
    const target = postAndroidVideo();
    await load();
    await longPress(target.image);
    const { requestId } = onlyRequest();
    api().onShown(requestId);

    api().onPlaying(requestId);

    expect(loud.video.paused).toBe(true);

    api().onClosed(requestId);

    expect(column.play).toHaveBeenCalledTimes(1);
    expect(loud.video.paused).toBe(false);
  });
});

describe("長押しの拡大表示の自動更新の持ち越し", () => {
  /** 新着ボタンのあるフォロー中タブを用意し、自動更新でのクリックを記録する。 */
  function addTimelineWithNewPosts() {
    history.replaceState({}, "", "/home");
    const clicked = vi.fn();
    const button = element("button", { type: "button" });
    button.addEventListener("click", clicked);
    document.body.append(
      element("div", {
        role: "tab",
        "aria-selected": "true",
        "aria-expanded": "false",
      }),
      element(
        "section",
        { "aria-labelledby": "timeline" },
        testid("cellInnerDiv", button),
      ),
    );
    return clicked;
  }

  /** 要求を出す。ネイティブからの応答（表示の通知）はまだ無い。 */
  async function requestPhoto(options: LoadOptions = {}) {
    const media = postPhoto();
    await load(options);
    await longPress(media.image);
    return { ...media, requestId: onlyRequest().requestId };
  }

  /** 要求を出し、ネイティブが表示を受け付けた状態にする。 */
  async function showPhoto(options: LoadOptions = {}) {
    const requested = await requestPhoto(options);
    api().onShown(requested.requestId);
    return requested;
  }

  it("拡大表示中は元のカラムの自動更新が持ち越される", async () => {
    const clicked = addTimelineWithNewPosts();
    const { requestId } = await showPhoto({ scripts: ["auto_reload"] });

    window.__multiColumnX.triggerReload();

    expect(clicked).not.toHaveBeenCalled();

    api().onClosed(requestId);
    window.__multiColumnX.triggerReload();

    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("指を離しても、ネイティブの取り消しが届いても持ち越しは続く", async () => {
    const media = postPhoto();
    await load();

    await pressAndHold(media.image);
    api().onShown(previewRequests()[0].requestId);
    touch("touchcancel", media.image, []);
    touch("touchend", media.image, []);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("閉じた通知で持ち越しをやめる", async () => {
    const { requestId } = await showPhoto();

    api().onClosed(requestId);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("別の要求の番号の閉じた通知では持ち越しを続ける", async () => {
    const { requestId } = await showPhoto();

    api().onClosed(requestId - 1);
    api().onPopupSelected(requestId - 1);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("ポップアップで表示を選んだ通知で持ち越しをやめる", async () => {
    const { requestId } = await showPhoto();

    api().onPopupSelected(requestId);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("後始末で持ち越しをやめる", async () => {
    await showPhoto();

    api().dispose();

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("要求が捨てられて表示の通知が無くても、次に指を置くと持ち越しをやめる", async () => {
    await requestPhoto();
    expect(window.__mcxMediaPreviewHold).toBe(true);

    touch("touchstart", document.body);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("要求が捨てられて表示の通知が無いまま2000msたつと、持ち越しをやめる", async () => {
    await requestPhoto();

    // 要求を出してから 400ms たっている
    await wait(1599);
    expect(window.__mcxMediaPreviewHold).toBe(true);
    await wait(1);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("表示の通知が届くと、2000msたっても持ち越しを続ける", async () => {
    await showPhoto();

    await wait(10_000);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("時間切れの後に遅れて届いた表示の通知で持ち越しが戻る", async () => {
    const { requestId } = await requestPhoto();
    await wait(1600);
    expect(window.__mcxMediaPreviewHold).toBe(false);

    api().onShown(requestId);

    expect(window.__mcxMediaPreviewHold).toBe(true);
    api().onClosed(requestId);
    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("表示中に指が置かれても持ち越しを続ける", async () => {
    await showPhoto();

    touch("touchstart", document.body);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("Aの時間切れの後でも、別の期限内の応答待ちBがあれば持ち越しを続ける", async () => {
    const media = postPhoto();
    await load();
    await longPress(media.image);
    await wait(1000);
    await pressAndHold(media.image);
    expect(previewRequests()).toHaveLength(2);

    // Aは要求から2000ms、Bは500msたつ
    await wait(1100);
    expect(window.__mcxMediaPreviewHold).toBe(true);
    await wait(900);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("応答待ちの要求Aの後に要求Bを出して、Aだけが表示されても、Aの通知が効く", async () => {
    const media = postPhoto();
    await load();
    await longPress(media.image);
    await wait(600);
    await longPress(media.image);
    const [first, second] = previewRequests();

    api().onShown(first.requestId);
    api().onClosed(second.requestId);
    expect(window.__mcxMediaPreviewHold).toBe(true);
    api().onClosed(first.requestId);
    // Bの応答待ちは期限内なので、Bの表示の通知がまだ間に合う
    expect(window.__mcxMediaPreviewHold).toBe(true);
    await wait(2000);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("表示中に指が置かれても、応答待ちの要求は期限まで残る", async () => {
    const media = postPhoto();
    await load();
    await longPress(media.image);
    await wait(100);
    await longPress(media.image);
    const [first, second] = previewRequests();
    api().onShown(first.requestId);

    touch("touchstart", document.body);
    api().onClosed(first.requestId);
    expect(window.__mcxMediaPreviewHold).toBe(true);
    api().onShown(second.requestId);
    api().onClosed(second.requestId);

    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("表示中のAの通知が応答待ちのBの時間切れで止まらない", async () => {
    const media = postPhoto();
    await load();
    await longPress(media.image);
    await wait(600);
    await longPress(media.image);
    const [first] = previewRequests();
    api().onShown(first.requestId);

    await wait(10_000);

    expect(window.__mcxMediaPreviewHold).toBe(true);
    api().onClosed(first.requestId);
    expect(window.__mcxMediaPreviewHold).toBe(false);
  });

  it("応答待ちの通知は表示の通知の前には効かない", async () => {
    const { requestId } = await requestPhoto();

    api().onClosed(requestId);
    api().onPopupSelected(requestId);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("2本目の指を足しただけでは持ち越しを続ける", async () => {
    const media = postPhoto();
    await load();
    await pressAndHold(media.image);

    touch("touchstart", document.body, [
      { x: 150, y: 150 },
      { x: 10, y: 10 },
    ]);

    expect(window.__mcxMediaPreviewHold).toBe(true);
  });

  it("読み込み直したページ（アプリの再起動やカラムの再読み込み）は持ち越していない", async () => {
    const clicked = addTimelineWithNewPosts();
    postPhoto();
    await load({ scripts: ["auto_reload"] });

    window.__multiColumnX.triggerReload();

    expect(window.__mcxMediaPreviewHold).not.toBe(true);
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});
