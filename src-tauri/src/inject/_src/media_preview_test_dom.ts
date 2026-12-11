// 拡大表示のテストで使う、X の DOM の形を組み立てる部品（本番のコードからは import しない）。
// 形は実際の画面を読み取って確認した構造（data-testid と入れ子）に合わせている。
import { vi } from "vitest";

export const PHOTO_THUMBNAIL =
  "https://pbs.twimg.com/media/PhotoA?format=jpg&name=small";
export const VIDEO_THUMBNAIL =
  "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA?format=jpg&name=small";
export const GIF_THUMBNAIL = "https://pbs.twimg.com/tweet_video_thumb/GifA.jpg";
export const CARD_THUMBNAIL =
  "https://pbs.twimg.com/card_img/200/CardA?format=jpg&name=360x360";

export function element(
  tag: string,
  attributes: Record<string, string> = {},
  ...children: Node[]
): HTMLElement {
  const created = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    created.setAttribute(name, value);
  }
  created.append(...children);
  return created;
}

export function testid(id: string, ...children: Node[]): HTMLElement {
  return element("div", { "data-testid": id }, ...children);
}

/** 背景画像の div と、その兄弟の透明な img（X の画像表示の形）。 */
export function imageParts(url: string): {
  box: HTMLElement;
  background: HTMLDivElement;
  image: HTMLImageElement;
} {
  const background = document.createElement("div");
  background.style.backgroundImage = `url("${url}")`;
  const image = document.createElement("img");
  image.setAttribute("src", url);
  return { box: element("div", {}, background, image), background, image };
}

export function article(...children: Node[]): HTMLElement {
  const time = element("a", { href: "/user/status/1" }, element("time"));
  const created = element("article", {}, time, ...children);
  document.body.append(created);
  return created;
}

export function photo(url = PHOTO_THUMBNAIL, index = 1) {
  const parts = imageParts(url);
  const tweetPhoto = testid("tweetPhoto", parts.box);
  const link = element(
    "a",
    { href: `/user/status/1/photo/${index}` },
    tweetPhoto,
  );
  return { link, tweetPhoto, ...parts };
}

export function postPhoto(url = PHOTO_THUMBNAIL) {
  const created = photo(url);
  article(created.link);
  return created;
}

/** 再生前の動画や GIF。中央に再生ボタンがある。 */
export function pendingVideo(url = VIDEO_THUMBNAIL) {
  const parts = imageParts(url);
  const playButton = element("button", { "data-testid": "playButton" });
  const interstitial = testid("previewInterstitial", parts.box, playButton);
  const tweetPhoto = testid("tweetPhoto", interstitial);
  return { tweetPhoto, playButton, ...parts };
}

export function postVideo(url = VIDEO_THUMBNAIL) {
  const created = pendingVideo(url);
  article(created.tweetPhoto);
  return created;
}

const ANDROID_VIDEO_THUMBNAIL =
  "https://pbs.twimg.com/media/VideoB?format=jpg&name=small";

/** Android のタイムラインの再生前の動画。tweetPhoto に包まれず、サムネイルは画像と同じパス。 */
export function androidVideo(url = ANDROID_VIDEO_THUMBNAIL) {
  const parts = imageParts(url);
  const playButton = element("button", { "data-testid": "playButton" });
  const interstitial = testid("previewInterstitial", parts.box, playButton);
  return { interstitial, playButton, ...parts };
}

export function postAndroidVideo(url = ANDROID_VIDEO_THUMBNAIL) {
  const created = androidVideo(url);
  article(created.interstitial);
  return created;
}

/** Android で動画を開いた全画面の一覧。 */
export function videoViewer(...children: Node[]): HTMLElement {
  const created = testid("vss-scroll-view", ...children);
  document.body.append(created);
  return created;
}

export interface VideoState {
  paused?: boolean;
  muted?: boolean;
  volume?: number;
}

export function setVideoState(
  video: HTMLVideoElement,
  state: VideoState,
): void {
  const values = { paused: false, muted: false, volume: 1, ...state };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(video, name, { configurable: true, value });
  }
}

/**
 * 再生と一時停止ができる動画にする（jsdom の video は再生できない）。
 * 戻り値で play / pause の呼び出しを確かめる。
 */
export function makePlayable(video: HTMLVideoElement, state: VideoState = {}) {
  const values = { paused: false, muted: false, volume: 1, ...state };
  let paused = values.paused;
  Object.defineProperty(video, "paused", {
    configurable: true,
    get: () => paused,
  });
  Object.defineProperty(video, "muted", {
    configurable: true,
    value: values.muted,
  });
  Object.defineProperty(video, "volume", {
    configurable: true,
    value: values.volume,
  });
  const pause = vi.fn(() => {
    paused = true;
  });
  const play = vi.fn(() => {
    paused = false;
    video.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  video.pause = pause;
  video.play = play;
  return { video, play, pause };
}

/** 再生部品に作り替わった動画。操作の帯は映像の下端に重なる。 */
export function playingVideo(url = VIDEO_THUMBNAIL, state: VideoState = {}) {
  const video = document.createElement("video");
  video.setAttribute("poster", url);
  setVideoState(video, state);
  const surface = element("div", { tabindex: "0" }, video);
  const thumb = element("div", { role: "slider" });
  const scrubber = testid("scrubber", thumb);
  const playPause = element("button", { "aria-label": "play" });
  const time = element("span", {}, document.createTextNode("0:01 / 0:10"));
  const mute = element("button", { "aria-label": "mute" });
  const gap = element("div");
  const band = element(
    "div",
    {},
    element("div", {}, scrubber),
    element("div", {}, playPause, time, gap, mute),
  );
  const component = testid("videoComponent", surface, element("div", {}, band));
  const player = testid("videoPlayer", component);
  const tweetPhoto = testid("tweetPhoto", player);
  return {
    tweetPhoto,
    player,
    component,
    surface,
    video,
    band,
    scrubber,
    slider: thumb,
    playPause,
    time,
    gap,
    mute,
  };
}

export function postPlayingVideo(
  url = VIDEO_THUMBNAIL,
  state: VideoState = {},
) {
  const created = playingVideo(url, state);
  article(created.tweetPhoto);
  return created;
}

/** 引用投稿の入れ物。 */
export function quoted(...children: Node[]): HTMLElement {
  return element("div", { role: "link", tabindex: "0" }, ...children);
}

/** リンクカード。画像の部分と文字の部分がある。 */
export function linkCard(media: Node) {
  const title = element("span", {}, document.createTextNode("title"));
  const detail = testid("card.layoutSmall.detail", title);
  const card = testid(
    "card.wrapper",
    testid(
      "card.layoutSmall.media",
      element("a", { role: "link", href: "https://t.co/x" }, media),
    ),
    element("a", { role: "link", href: "https://t.co/x" }, detail),
  );
  article(card);
  return { card, title };
}

/**
 * 小さい動画のリンクカード（youtube.com 等）。2026-12-12 に実 DOM（Windows の WebView2）で確認した形。
 * 画像（背景画像の div と img）を持つ枝と、中央に「プレイ」を重ねる枝が兄弟で、
 * カーソルの下になるのは全面を覆う重ね表示の側。
 */
export function smallVideoLinkCard(url = CARD_THUMBNAIL) {
  const parts = imageParts(url);
  const overlay = element(
    "div",
    {},
    element("div", { "aria-label": "play" }, element("svg")),
  );
  const media = testid(
    "card.layoutSmall.media",
    element(
      "div",
      {},
      element(
        "div",
        {},
        element("div", { style: "padding-bottom: 100%;" }),
        element("div", {}, element("div", {}, parts.box)),
      ),
      overlay,
    ),
  );
  const title = element("span", {}, document.createTextNode("title"));
  const detail = testid("card.layoutSmall.detail", title);
  const card = testid(
    "card.wrapper",
    media,
    element("div", {}, element("button", { role: "button" }, detail)),
  );
  article(card);
  return { card, media, overlay, detail, title, ...parts };
}

/** プロフィールのメディアタブの一覧の 1 件（data-testid が無い）。 */
export function mediaTabItem(url = PHOTO_THUMBNAIL) {
  const parts = imageParts(url);
  const link = element(
    "a",
    { role: "link", href: "/user/status/1/photo/1" },
    element("div", {}, parts.box),
  );
  document.body.append(
    element("ul", {}, element("li", { role: "listitem" }, link)),
  );
  return { link, ...parts };
}

/** 要素に React の内部データ（fiber）を付ける。props は段数ごとに指定する。 */
export function attachFiber(
  target: Element,
  propsByDepth: Record<number, unknown>,
): void {
  const depths = Object.keys(propsByDepth).map(Number);
  let fiber: { memoizedProps: unknown; return: unknown } | null = null;
  for (let depth = Math.max(...depths); depth >= 0; depth--) {
    fiber = { memoizedProps: propsByDepth[depth] ?? {}, return: fiber };
  }
  (target as unknown as Record<string, unknown>)["__reactFiber$test"] = fiber;
}

export const MP4_LOW = "https://video.twimg.com/amplify_video/100/low.mp4";
export const MP4_HIGH = "https://video.twimg.com/amplify_video/100/high.mp4";
const PLAYLIST = "https://video.twimg.com/amplify_video/100/pl.m3u8";

/** 投稿データの動画（content_type / url の形）。 */
export function tweetMedia(
  thumbnail = "https://pbs.twimg.com/amplify_video_thumb/100/img/VideoA.jpg",
  variants: unknown[] = [
    { content_type: "application/x-mpegURL", url: PLAYLIST },
    { content_type: "video/mp4", url: MP4_LOW, bitrate: 632000 },
    { content_type: "video/mp4", url: MP4_HIGH, bitrate: 2176000 },
  ],
) {
  return {
    extended_entities: {
      media: [{ media_url_https: thumbnail, video_info: { variants } }],
    },
  };
}

/** 再生部品のデータ（type / src の形）。 */
export function playerVariants(url = MP4_HIGH) {
  return [
    { type: "application/x-mpegURL", src: PLAYLIST },
    { type: "video/mp4", src: url, bitrate: 2176000 },
  ];
}

export const HLS_ONLY = [
  { content_type: "application/x-mpegURL", url: PLAYLIST },
];
