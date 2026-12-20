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

export interface McxPreviewVideoData {
  /** ダウンロードに使う variants（HLS を含む）。取得できなければ空 */
  variants: McxPreviewVariant[];
  /** 再生に使う mp4。無ければ null */
  url: string | null;
  /** メディアを持つ投稿の id（保存名に使う）。分からなければ空 */
  statusId: string;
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

/** 投稿の id。数字だけの文字列でなければ空。 */
function mcxPreviewStatusId(tweet: unknown): string {
  const id = mcxPreviewDig(tweet, "id_str");
  return typeof id === "string" && /^\d+$/.test(id) ? id : "";
}

/** 投稿のデータ（引用・リポストを含む）から、サムネイルが一致する動画の variants と投稿の id を返す。 */
function mcxPreviewTweetVariants(
  props: unknown,
  key: string,
): { variants: McxPreviewVariant[]; statusId: string } {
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
      return {
        variants: mcxPreviewToVariants(
          mcxPreviewDig(matched, "video_info", "variants"),
        ),
        statusId: mcxPreviewStatusId(source),
      };
    }
  }
  return { variants: [], statusId: "" };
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
  /** tweet の variants を持っていた投稿の id */
  statusId: string;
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
      const tweet = mcxPreviewTweetVariants(props, key);
      if (tweet.variants.length > 0) {
        found.tweet = tweet.variants;
        found.statusId = tweet.statusId;
      }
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

/**
 * 新しい X の画面: 動画プレイヤー（video の親）の fiber の children.props から、variants（mp4 の
 * progressiveSrc / downloadUrl だけの場合を含む）と投稿の id を取る。旧 DOM では何も足さない
 */
function mcxPreviewAddNewVideoInfo(
  target: McxPreviewTarget,
  found: McxPreviewFound,
): void {
  const hub = window.__mcxXDom;
  const video = target.element.querySelector("video");
  const player = video ? hub?.videoPlayerOf(video) : null;
  const info = player ? hub?.videoInfoOf(player) : null;
  if (!info) return;
  if (found.player.length === 0) {
    found.player = info.variants.map((variant) => ({
      contentType: variant.contentType,
      url: variant.url,
      bitrate: variant.bitrate ?? 0,
    }));
  }
  if (found.statusId === "") found.statusId = info.videoId ?? "";
}

/** GIF はサムネイルの名前から動画の URL が決まる。 */
function mcxPreviewGifUrl(key: string): string | null {
  const id = key.match(/^\/tweet_video_thumb\/([A-Za-z0-9_-]+)$/)?.[1];
  return id ? `${MCX_PREVIEW_VIDEO_ORIGIN}tweet_video/${id}.mp4` : null;
}

/** 再生できる mp4 を含む variants。GIF は名前から組み立て、どちらも無ければ見つかったもの。 */
function mcxPreviewSelectVariants(
  target: McxPreviewTarget,
  found: McxPreviewFound,
): McxPreviewVariant[] {
  const sources = [found.tweet, found.player, found.media];
  const playable = sources.find((v) => mcxPreviewBestMp4(v) !== null);
  if (playable) return playable;
  const gifUrl = target.kind === "gif" ? mcxPreviewGifUrl(target.key) : null;
  if (gifUrl) return [{ contentType: "video/mp4", url: gifUrl, bitrate: 0 }];
  return sources.find((v) => v.length > 0) ?? [];
}

/** 動画や GIF の再生とダウンロードに使うデータ。 */
export function mcxPreviewVideoData(
  target: McxPreviewTarget,
): McxPreviewVideoData {
  const found: McxPreviewFound = {
    tweet: [],
    player: [],
    media: [],
    statusId: "",
  };
  target.element
    .querySelectorAll('[data-testid="videoComponent"]')
    .forEach((player) => {
      mcxPreviewSearchFiber(player, target.key, true, found);
    });
  mcxPreviewSearchFiber(target.element, target.key, false, found);
  mcxPreviewAddNewVideoInfo(target, found);
  const variants = mcxPreviewSelectVariants(target, found);
  return {
    variants,
    url: mcxPreviewBestMp4(variants),
    statusId: found.statusId,
  };
}

/** 動画や GIF の拡大表示で再生する mp4 の URL。取得できなければ null（HLS だけの場合を含む）。 */
export function mcxPreviewVideoUrl(target: McxPreviewTarget): string | null {
  return mcxPreviewVideoData(target).url;
}
