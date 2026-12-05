// 拡大表示で読み込む高解像度の画像と動画の URL の抽出。
// このファイルを import してよいのは media_preview エントリとその配下だけ。
// 動画の URL は DOM に無いため、X の React の内部データ（fiber）から取り出す。

import {
  mcxPreviewMediaKey,
  type McxPreviewTarget,
} from "./media_preview_target";

/** fiber を上へたどる段数の上限。投稿のデータは深い位置にある（実測で 61 段まで）。 */
const MCX_PREVIEW_FIBER_DEPTH = 80;
const MCX_PREVIEW_VIDEO_ORIGIN = "https://video.twimg.com/";

interface McxPreviewFiber {
  memoizedProps?: unknown;
  return?: McxPreviewFiber | null;
}

interface McxPreviewVariant {
  contentType: string;
  url: string;
  bitrate: number;
}

/** 画像の拡大表示に使う、大きい画像の URL。 */
export function mcxPreviewImageUrl(thumbnailUrl: string): string {
  let url: URL;
  try {
    url = new URL(thumbnailUrl);
  } catch {
    return thumbnailUrl;
  }
  if (url.pathname.startsWith("/card_img/")) {
    url.searchParams.set("name", "orig");
    return url.toString();
  }
  if (!url.pathname.startsWith("/media/")) return thumbnailUrl;
  const extension = url.pathname.match(/\.([A-Za-z0-9]+)$/)?.[1];
  const format = url.searchParams.get("format") ?? extension ?? "jpg";
  const path = url.pathname.replace(/\.[A-Za-z0-9]+$/, "");
  return `${url.origin}${path}?format=${encodeURIComponent(format)}&name=large`;
}

/** value[path[0]][path[1]]… を返す。途中がオブジェクトでなければ undefined。 */
function mcxPreviewDig(value: unknown, ...path: (string | number)[]): unknown {
  return path.reduce<unknown>(
    (current, name) =>
      typeof current === "object" && current !== null
        ? (current as Record<string | number, unknown>)[name]
        : undefined,
    value,
  );
}

function mcxPreviewGetFiber(element: Element): McxPreviewFiber | null {
  const name = Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
  return name
    ? ((element as unknown as Record<string, unknown>)[name] as McxPreviewFiber)
    : null;
}

/** 投稿データの形（content_type / url）と再生部品の形（type / src）の両方を読む。 */
function mcxPreviewToVariants(raw: unknown): McxPreviewVariant[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const contentType =
      mcxPreviewDig(item, "content_type") ?? mcxPreviewDig(item, "type");
    const url = mcxPreviewDig(item, "url") ?? mcxPreviewDig(item, "src");
    const bitrate = mcxPreviewDig(item, "bitrate");
    if (typeof contentType !== "string" || typeof url !== "string") return [];
    return [
      { contentType, url, bitrate: typeof bitrate === "number" ? bitrate : 0 },
    ];
  });
}

/** 再生できる mp4 のうちビットレートが最大のもの。 */
function mcxPreviewBestMp4(variants: McxPreviewVariant[]): string | null {
  const playable = variants
    .filter(
      (variant) =>
        variant.contentType === "video/mp4" &&
        variant.url.startsWith(MCX_PREVIEW_VIDEO_ORIGIN),
    )
    .sort((a, b) => b.bitrate - a.bitrate);
  return playable[0]?.url ?? null;
}

/** 投稿のデータ（引用・リポストを含む）から、サムネイルが一致する動画の variants を返す。 */
function mcxPreviewTweetVariants(
  props: unknown,
  key: string,
): McxPreviewVariant[] {
  const tweet = mcxPreviewDig(props, "tweet");
  const sources = [
    tweet,
    mcxPreviewDig(tweet, "retweeted_status"),
    mcxPreviewDig(tweet, "quoted_status"),
    mcxPreviewDig(tweet, "retweeted_status", "quoted_status"),
  ];
  for (const source of sources) {
    const media = mcxPreviewDig(source, "extended_entities", "media");
    if (!Array.isArray(media)) continue;
    const matched = media.find((item) => {
      const url = mcxPreviewDig(item, "media_url_https");
      return typeof url === "string" && mcxPreviewMediaKey(url) === key;
    });
    if (matched) {
      return mcxPreviewToVariants(
        mcxPreviewDig(matched, "video_info", "variants"),
      );
    }
  }
  return [];
}

/**
 * `media[0].source.variants` を返す。poster がサムネイルと一致するものはどこにあってもよく、
 * poster が無いものは箱の内側の再生部品からたどった場合だけ使う。
 */
function mcxPreviewMediaVariants(
  props: unknown,
  key: string,
  fromInnerPlayer: boolean,
): McxPreviewVariant[] {
  const media = mcxPreviewDig(props, "media", 0);
  const poster = mcxPreviewDig(media, "poster", "url");
  const accepted =
    typeof poster === "string"
      ? mcxPreviewMediaKey(poster) === key
      : fromInnerPlayer;
  return accepted
    ? mcxPreviewToVariants(mcxPreviewDig(media, "source", "variants"))
    : [];
}

interface McxPreviewFound {
  tweet: McxPreviewVariant[];
  player: McxPreviewVariant[];
  media: McxPreviewVariant[];
}

function mcxPreviewSearchFiber(
  start: Element,
  key: string,
  fromInnerPlayer: boolean,
  found: McxPreviewFound,
): void {
  let fiber = mcxPreviewGetFiber(start);
  for (let depth = 0; fiber && depth < MCX_PREVIEW_FIBER_DEPTH; depth++) {
    const props = fiber.memoizedProps;
    if (found.tweet.length === 0) {
      found.tweet = mcxPreviewTweetVariants(props, key);
    }
    if (found.player.length === 0 && fromInnerPlayer) {
      found.player = mcxPreviewToVariants(mcxPreviewDig(props, "variants"));
    }
    if (found.media.length === 0) {
      found.media = mcxPreviewMediaVariants(props, key, fromInnerPlayer);
    }
    fiber = fiber.return ?? null;
  }
}

/** GIF はサムネイルの名前から動画の URL が決まる。 */
function mcxPreviewGifUrl(key: string): string | null {
  const id = key.match(/^\/tweet_video_thumb\/([A-Za-z0-9_-]+)$/)?.[1];
  return id ? `${MCX_PREVIEW_VIDEO_ORIGIN}tweet_video/${id}.mp4` : null;
}

/** 動画や GIF の拡大表示で再生する mp4 の URL。取得できなければ null（HLS だけの場合を含む）。 */
export function mcxPreviewVideoUrl(target: McxPreviewTarget): string | null {
  const found: McxPreviewFound = { tweet: [], player: [], media: [] };
  target.element
    .querySelectorAll('[data-testid="videoComponent"]')
    .forEach((player) => {
      mcxPreviewSearchFiber(player, target.key, true, found);
    });
  mcxPreviewSearchFiber(target.element, target.key, false, found);
  const url =
    mcxPreviewBestMp4(found.tweet) ??
    mcxPreviewBestMp4(found.player) ??
    mcxPreviewBestMp4(found.media);
  if (url) return url;
  return target.kind === "gif" ? mcxPreviewGifUrl(target.key) : null;
}
