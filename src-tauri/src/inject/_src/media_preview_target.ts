// 拡大表示の対象メディアの判定。DOM を読むだけで書き換えない。
// このファイルを import してよいのは media_preview エントリとその配下だけ
// （別のエントリからも import すると Rollup の共有チャンクができ、include_str! の連結が壊れる）。
// 連結後はトップレベル名を全スクリプトで共有するため、名前には mcxPreview の接頭辞を付ける。

type McxPreviewKind = "photo" | "video" | "gif";

export interface McxPreviewTarget {
  /** 元のメディアの箱（矩形の基準） */
  element: HTMLElement;
  kind: McxPreviewKind;
  thumbnailUrl: string;
  /** サムネイル URL の pathname から拡張子を除いたもの */
  key: string;
  /** サムネイル画像の画素数（分からなければ 0） */
  naturalWidth: number;
  naturalHeight: number;
}

export interface McxPreviewTargetContext {
  pathname: string;
  blurEnabled: boolean;
  /** 長押しで操作する場合。再生中の動画と操作部分も対象にする（その 2 つを除くのはホバーだけ） */
  allowPlaying?: boolean;
}

const MCX_PREVIEW_THUMBNAIL_HOST = "pbs.twimg.com";
const MCX_PREVIEW_VIDEO_BOX_SELECTOR =
  'video, [data-testid="videoPlayer"], [data-testid="previewInterstitial"]';
const MCX_PREVIEW_CARD_MEDIA_SELECTOR =
  '[data-testid="card.layoutSmall.media"], [data-testid="card.layoutLarge.media"]';
const MCX_PREVIEW_PLAYER_SELECTOR =
  '[data-testid="videoPlayer"], [data-testid="videoComponent"]';

/** サムネイル URL を、同じメディアかを比べるキー（pathname から拡張子を除いたもの）にする。 */
export function mcxPreviewMediaKey(url: string): string | null {
  try {
    return new URL(url).pathname.replace(/\.[A-Za-z0-9]+$/, "");
  } catch {
    return null;
  }
}

/** X のメディア配信のサムネイル URL を種類に分ける。対象外の画像は null。 */
function mcxPreviewClassifyThumbnail(url: string): McxPreviewKind | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== MCX_PREVIEW_THUMBNAIL_HOST
  ) {
    return null;
  }
  const path = parsed.pathname;
  if (path.startsWith("/media/") || path.startsWith("/card_img/")) {
    return "photo";
  }
  if (
    path.startsWith("/ext_tw_video_thumb/") ||
    path.startsWith("/amplify_video_thumb/")
  ) {
    return "video";
  }
  if (path.startsWith("/tweet_video_thumb/")) return "gif";
  return null;
}

/** セレクタに一致する要素を、自身を含めて返す。 */
function mcxPreviewSelectIn(box: Element, selector: string): Element[] {
  const inner = Array.from(box.querySelectorAll(selector));
  return box.matches(selector) ? [box, ...inner] : inner;
}

/** 背景画像を持つ div で、兄弟に img があるもの（X の画像表示の形）。 */
function mcxPreviewIsBackgroundImage(element: Element): boolean {
  if (!(element instanceof HTMLDivElement)) return false;
  if (!element.style.backgroundImage.includes("url(")) return false;
  return Array.from(element.parentElement?.children ?? []).some(
    (sibling) => sibling.tagName === "IMG",
  );
}

/** リンクカードの画像部分。文字の部分はこの要素の外にある。 */
function mcxPreviewFindCardBox(node: Element): HTMLElement | null {
  const card = node.closest('div[data-testid="card.wrapper"]');
  if (!card) return null;
  let current: Element | null = node;
  while (current && card.contains(current)) {
    if (
      current instanceof HTMLElement &&
      Array.from(current.children).some(mcxPreviewIsBackgroundImage)
    ) {
      return current;
    }
    current = current.parentElement;
  }
  // 小さい動画リンクカードは、画像の枝と中央の「プレイ」の重ね表示の枝が兄弟で、
  // 重ね表示の上からは画像の枝をたどれない。画像部分（media）ごと対象にする
  // （文字の部分は media の外にあるため含まれない）
  const media = node.closest<HTMLElement>(MCX_PREVIEW_CARD_MEDIA_SELECTOR);
  if (
    media &&
    card.contains(media) &&
    Array.from(media.querySelectorAll("div")).some(mcxPreviewIsBackgroundImage)
  ) {
    return media;
  }
  return null;
}

/** プロフィールのメディアタブの画像や動画（data-testid が無い）。 */
function mcxPreviewFindGridBox(node: Element): HTMLElement | null {
  const link = node.closest<HTMLElement>('li[role="listitem"] a[role="link"]');
  const href = link?.getAttribute("href") ?? "";
  return /\/status\/\d+\/(photo|video)\/\d+$/.test(href) ? link : null;
}

/** 新しい X の画面のメディアタブの動画（href が /status/<id>/video/<n> の a。main の中の listitem）。 */
function mcxPreviewFindNewGridBox(node: Element): HTMLElement | null {
  const link = node.closest<HTMLElement>(
    '[role="listitem"] a[href*="/status/"]',
  );
  const href = link?.getAttribute("href") ?? "";
  return link && link.closest("main") && /\/status\/\d+\/video\/\d+$/.test(href)
    ? link
    : null;
}

/** 新しい X の画面のリンクカードの画像部分（card_img の img の親）。文字の部分はこの要素の外にある。 */
function mcxPreviewFindNewCardBox(node: Element): HTMLElement | null {
  const link = node.closest("a");
  const image = link ? window.__mcxXDom?.cardImagesIn(link)[0] : undefined;
  const box = image?.parentElement;
  return box?.contains(node) ? box : null;
}

/**
 * 新しい X の画面の対象メディアの箱。動画・GIF は video の親（動画プレイヤー）、写真とメディアタブの
 * 動画はそのリンク（a）、リンクカードは画像の親。
 */
function mcxPreviewFindNewBox(node: Element): HTMLElement | null {
  const hub = window.__mcxXDom;
  if (!hub) return null;
  const player = hub.videoPlayerOf(node);
  if (player) return player;
  const link = node.closest<HTMLElement>("a");
  if (link && hub.isPhotoLink(link)) return link;
  return mcxPreviewFindNewGridBox(node) ?? mcxPreviewFindNewCardBox(node);
}

function mcxPreviewFindBox(node: Element): HTMLElement | null {
  return (
    node.closest<HTMLElement>('div[data-testid="tweetPhoto"]') ??
    node.closest<HTMLElement>(
      '[data-testid="videoPlayer"], [data-testid="previewInterstitial"]',
    ) ??
    mcxPreviewFindCardBox(node) ??
    mcxPreviewFindGridBox(node) ??
    mcxPreviewFindNewBox(node)
  );
}

function mcxPreviewBackgroundUrl(element: Element): string | null {
  if (!(element instanceof HTMLElement)) return null;
  const match = element.style.backgroundImage.match(/url\(["']?(.*?)["']?\)/);
  return match ? match[1] : null;
}

/** 箱の中のサムネイル URL の候補（動画の poster、画像、背景画像の順）。 */
function mcxPreviewThumbnailCandidates(box: Element): string[] {
  const posters = mcxPreviewSelectIn(box, "video[poster]").map((video) =>
    video.getAttribute("poster"),
  );
  const images = mcxPreviewSelectIn(box, "img[src]").map((image) =>
    image.getAttribute("src"),
  );
  const backgrounds = mcxPreviewSelectIn(box, '[style*="background"]').map(
    mcxPreviewBackgroundUrl,
  );
  return [...posters, ...images, ...backgrounds].filter(
    (url): url is string => !!url,
  );
}

/**
 * 閲覧の警告で隠されているか。警告は箱の祖先にぼかしを掛ける。
 * 画像ぼかし（blur_image）の blur は箱の内側の要素に付くため、ここでは数えない。
 */
function mcxPreviewIsHiddenByWarning(box: Element): boolean {
  let current = box.parentElement;
  while (current) {
    if (getComputedStyle(current).filter?.includes("blur(")) return true;
    // 旧 DOM は article、新しい画面は div[role=article]（内側の article[role=none] は越える）
    if (
      current.getAttribute("role") === "article" ||
      (current.tagName === "ARTICLE" && current.getAttribute("role") !== "none")
    ) {
      return false;
    }
    current = current.parentElement;
  }
  return false;
}

/** inline の filter にぼかしが掛かっているか（解除すると inline の filter は空になる）。 */
function mcxPreviewHasInlineBlur(element: Element): boolean {
  return (element as HTMLElement).style.filter.includes("blur(");
}

/** 新しい X の画面: ぼかされた写真・リンクカードの img と、ぼかされた動画プレイヤー（video を直下に持つ div）。 */
function mcxPreviewIsNewMosaicked(box: Element): boolean {
  return (
    mcxPreviewSelectIn(box, "img").some(mcxPreviewHasInlineBlur) ||
    mcxPreviewSelectIn(box, "div").some(
      (element) =>
        Array.from(element.children).some((c) => c.tagName === "VIDEO") &&
        mcxPreviewHasInlineBlur(element),
    )
  );
}

/**
 * 画像ぼかし（blur_image）がかかっているか。再生前のサムネイル（背景画像の div）と、
 * 再生が始まって作り替えられた再生部品（videoPlayer）のどちらも対象。
 */
function mcxPreviewIsMosaicked(box: Element): boolean {
  const thumbnailBlurred = mcxPreviewSelectIn(box, "div").some(
    (element) =>
      mcxPreviewIsBackgroundImage(element) && mcxPreviewHasInlineBlur(element),
  );
  return (
    thumbnailBlurred ||
    mcxPreviewSelectIn(box, '[data-testid="videoPlayer"]').some(
      mcxPreviewHasInlineBlur,
    ) ||
    mcxPreviewIsNewMosaicked(box)
  );
}

/**
 * GIF の動画要素か。X の GIF は muted でも volume 0 でもないが、音を持たない。
 */
function mcxPreviewIsGifVideo(video: HTMLVideoElement): boolean {
  const source = video.getAttribute("src") ?? video.currentSrc ?? "";
  return (
    (video.getAttribute("poster") ?? "").includes("/tweet_video_thumb/") ||
    source.startsWith("https://video.twimg.com/tweet_video/")
  );
}

/** 音が出る状態で再生している動画か。 */
export function mcxPreviewIsAudibleVideo(video: HTMLVideoElement): boolean {
  return (
    !video.paused &&
    !video.muted &&
    video.volume > 0 &&
    !mcxPreviewIsGifVideo(video)
  );
}

function mcxPreviewIsWatchedWithSound(node: Element, box: Element): boolean {
  const player = node.closest('[data-testid="videoPlayer"]');
  const videos = [box, ...(player ? [player] : [])].flatMap((root) =>
    mcxPreviewSelectIn(root, "video"),
  );
  return videos.some((video) =>
    mcxPreviewIsAudibleVideo(video as HTMLVideoElement),
  );
}

/**
 * 再生位置のバーを含む操作の帯。時刻表示などの隙間も帯の一部になる。
 * 再生位置のバーから上へたどり、映像を含まずにボタンを含む最初の祖先を帯とする。
 */
function mcxPreviewFindControlBand(
  anchor: Element,
  player: Element,
): Element | null {
  let current = anchor.parentElement;
  while (current && current !== player && !current.querySelector("video")) {
    if (current.querySelector("button")) return current;
    current = current.parentElement;
  }
  return null;
}

function mcxPreviewIsOnControlBand(node: Element): boolean {
  const player = node.closest('[data-testid="videoComponent"]');
  if (!player) return false;
  const anchors = player.querySelectorAll(
    '[data-testid="scrubber"], [role="slider"]',
  );
  return Array.from(anchors).some((anchor) =>
    mcxPreviewFindControlBand(anchor, player)?.contains(node),
  );
}

/** 動画の再生コントロール（再生前の動画の中央の再生ボタンを含む）の上か。 */
function mcxPreviewIsOnVideoControl(node: Element): boolean {
  if (window.__mcxXDom?.isOnPlayerControl(node)) return true;
  if (
    node.closest('button[data-testid="playButton"], [data-testid="scrubber"]')
  ) {
    return true;
  }
  const player = node.closest(MCX_PREVIEW_PLAYER_SELECTOR);
  if (!player) return false;
  const control = node.closest(
    'button, [role="slider"], [role="progressbar"], [role="menu"], input',
  );
  if (control && player.contains(control) && !control.querySelector("video")) {
    return true;
  }
  return mcxPreviewIsOnControlBand(node);
}

/** サムネイルを表示している画像の画素数。 */
function mcxPreviewNaturalSize(
  box: Element,
  key: string,
): { naturalWidth: number; naturalHeight: number } {
  const image = mcxPreviewSelectIn(box, "img[src]").find(
    (element) => mcxPreviewMediaKey(element.getAttribute("src") ?? "") === key,
  ) as HTMLImageElement | undefined;
  return {
    naturalWidth: image?.naturalWidth ?? 0,
    naturalHeight: image?.naturalHeight ?? 0,
  };
}

/** カーソルの下の要素が、拡大表示しない場所（DM・すでに全画面のメディアなど）にあるか。 */
function mcxPreviewIsInExcludedArea(
  node: Element,
  context: McxPreviewTargetContext,
): boolean {
  if (node.closest("[data-mcx-blur-toggle]")) return true;
  if (
    context.pathname.startsWith("/messages") ||
    context.pathname.startsWith("/i/chat") ||
    node.closest('[data-testid="DMDrawer"]')
  ) {
    return true;
  }
  // 写真や動画を開いた画面に表示中のメディアは、すでに画面いっぱいに出ている
  if (node.closest('[data-testid="swipe-to-dismiss"]')) return true;
  // 新しい X の画面: DM・チャット・Grok のドックと、メディアビューア（URL が /photo/N・/video/N・/mediaviewer の dialog）
  const hub = window.__mcxXDom;
  if (hub?.isInDock(node)) return true;
  if (
    hub?.isMediaViewerOpen(document, { pathname: context.pathname }) &&
    node.closest('[role="dialog"]')
  ) {
    return true;
  }
  // Android で動画を開いた全画面の一覧に表示中の動画は、すでに画面いっぱいに出ている
  return (
    !!context.allowPlaying && !!node.closest('[data-testid="vss-scroll-view"]')
  );
}

/** メディアの枠が、警告・モザイク・再生中などの理由で拡大表示しない状態か。 */
function mcxPreviewIsSuppressedBox(
  node: Element,
  box: Element,
  context: McxPreviewTargetContext,
): boolean {
  if (mcxPreviewIsHiddenByWarning(box)) return true;
  if (context.blurEnabled && mcxPreviewIsMosaicked(box)) return true;
  if (context.allowPlaying) return false;
  return (
    mcxPreviewIsWatchedWithSound(node, box) || mcxPreviewIsOnVideoControl(node)
  );
}

/** カーソルの下の要素から、拡大表示の対象メディアを返す。対象でなければ null。 */
export function mcxPreviewFindTarget(
  node: Element,
  context: McxPreviewTargetContext,
): McxPreviewTarget | null {
  if (mcxPreviewIsInExcludedArea(node, context)) return null;

  const box = mcxPreviewFindBox(node);
  if (!box) return null;
  const thumbnailUrl = mcxPreviewThumbnailCandidates(box).find(
    (url) => mcxPreviewClassifyThumbnail(url) !== null,
  );
  if (!thumbnailUrl) return null;
  const key = mcxPreviewMediaKey(thumbnailUrl);
  const classified = mcxPreviewClassifyThumbnail(thumbnailUrl);
  if (!key || !classified) return null;

  if (mcxPreviewIsSuppressedBox(node, box, context)) return null;

  const hasVideo =
    mcxPreviewSelectIn(box, MCX_PREVIEW_VIDEO_BOX_SELECTOR).length > 0;
  return {
    element: box,
    kind: classified === "photo" && hasVideo ? "video" : classified,
    thumbnailUrl,
    key,
    ...mcxPreviewNaturalSize(box, key),
  };
}
