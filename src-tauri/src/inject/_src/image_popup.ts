// src-tauri/src/inject/_src/image_popup.ts
// コマンド名定数の一覧は constants.ts を参照
const OPEN_POPUP_WINDOW = "open_popup_window";

// --- 純粋関数（vitest で単体テストする） ---

/**
 * href をメディア種別へ分類する。動画判定を画像より優先し排他的に分類する。
 * - video: /status/<id>/video/
 * - image: /status/<id>/photo/ または /i/status/<id>
 * - それ以外: null
 */
export function classifyMediaHref(href: string): "image" | "video" | null {
  if (/\/status\/\d+\/video\//.test(href)) return "video";
  if (/\/status\/\d+\/photo\//.test(href) || /\/i\/status\/\d+/.test(href)) {
    return "image";
  }
  return null;
}

export function isMediaLink(href: string): boolean {
  return classifyMediaHref(href) !== null;
}

function resolveAbsolute(href: string): string {
  return href.startsWith("http") ? href : "https://x.com" + href;
}

export interface MediaPopupGateConfig {
  imagePopupEnabled?: boolean;
  videoPopupEnabled?: boolean;
  /** Android（mobile）の init script でだけ true が埋め込まれる。デスクトップでは undefined。 */
  mediaPopupRequiresMultiColumn?: boolean;
}

/** 種別ごとの設定 + 実効列数 + 送信経路から、ポップアップ傍受を有効にするかを返す。 */
export function isMediaPopupEnabled(
  kind: "image" | "video",
  config: MediaPopupGateConfig | undefined,
  env: { hasBridge: boolean; multiColumnActive: boolean | undefined },
): boolean {
  // 既定（undefined）は後方互換のため有効扱い。
  const kindEnabled =
    kind === "image"
      ? config?.imagePopupEnabled !== false
      : config?.videoPopupEnabled !== false;
  if (!kindEnabled) return false;
  // デスクトップ: 従来どおり設定だけで決まる（列数・ブリッジに依存しない）。
  if (config?.mediaPopupRequiresMultiColumn !== true) return true;
  // Android: 複数列表示中 かつ 届ける手段（ブリッジ）がある場合だけ。undefined は false 扱い。
  return env.hasBridge && env.multiColumnActive === true;
}

export type MediaPopupTransport = "bridge" | "invoke" | "none";

/** 送信経路を選ぶ。Android ブリッジがあれば優先し、無ければ Tauri invoke、どちらも無ければ none。 */
export function chooseMediaPopupTransport(env: {
  hasBridge: boolean;
  hasInvoke: boolean;
}): MediaPopupTransport {
  if (env.hasBridge) return "bridge";
  return env.hasInvoke ? "invoke" : "none";
}

// --- DOM 依存ヘルパー（jsdom で単体テストする） ---

/**
 * 動画サムネイル（再生ボタン外）のタップから、同じプレビュー領域の playButton を返す。
 * target から祖先を辿り、previewInterstitial を最初に含む祖先をプレビュー領域とみなす。
 */
export function findPlayButtonForMediaTap(target: Element): Element | null {
  // <a> 内（画像リンクなど）は従来のリンク判定を優先する。
  if (target.closest("a")) return null;
  return (
    findLegacyPlayButtonForMediaTap(target) ??
    // 新しい X の画面: 再生前の動画の映像・全面ボタン・サムネイルのタップから、その動画の再生ボタン
    window.__mcxXDom?.playButtonForTap(target) ??
    null
  );
}

function findLegacyPlayButtonForMediaTap(target: Element): Element | null {
  const interstitial = '[data-testid="previewInterstitial"]';
  let area: Element | null = target;
  while (area && !area.querySelector(interstitial)) {
    area = area.parentElement;
  }
  if (!area) return null;
  // ツイート全体（article・引用コンテナ）や、本文・ユーザー名・リンクを含む領域は
  // メディア専用のプレビュー領域ではないので対象外。
  if (area.matches('article, div[role="link"][tabindex="0"]')) return null;
  if (
    area.querySelector(
      '[data-testid="tweetText"], [data-testid="User-Name"], a',
    )
  ) {
    return null;
  }
  // 複数動画の領域で別の動画に誤マッチしないよう、ちょうど 1 つのときだけ採用する。
  const interstitials = area.querySelectorAll(interstitial);
  if (interstitials.length !== 1) return null;
  return interstitials[0].querySelector('button[data-testid="playButton"]');
}

// --- ポップアップに先出しする画像の選択 ---
// カラムに表示中の URL をそのまま返す（大きさの指定を書き換えるとキャッシュが効かない）

const LEGACY_PLAYER_SELECTOR = '[data-testid="videoPlayer"]';
const LEGACY_INTERSTITIAL_SELECTOR = '[data-testid="previewInterstitial"]';
const TWEET_PHOTO_SELECTOR = '[data-testid="tweetPhoto"]';

/** X の画像配信の URL。投稿者のアイコンと絵文字は除く。 */
function isPreviewImageUrl(url: string): boolean {
  try {
    const { protocol, hostname, pathname } = new URL(url);
    return (
      protocol === "https:" &&
      hostname === "pbs.twimg.com" &&
      !pathname.startsWith("/profile_images/") &&
      !pathname.startsWith("/emoji/")
    );
  } catch {
    return false;
  }
}

function selectWithSelf(box: Element, selector: string): Element[] {
  const inner = Array.from(box.querySelectorAll(selector));
  return box.matches(selector) ? [box, ...inner] : inner;
}

function displayedArea(element: Element): number {
  const { width, height } = element.getBoundingClientRect();
  return width * height;
}

/** 箱の中の画像のうち、最も大きく表示されているもの。 */
function largestImageIn(
  box: Element,
): { element: HTMLImageElement; url: string } | null {
  return (
    (selectWithSelf(box, "img") as HTMLImageElement[])
      .map((element) => ({ element, url: element.currentSrc || element.src }))
      .filter(({ url }) => isPreviewImageUrl(url))
      .sort((a, b) => displayedArea(b.element) - displayedArea(a.element))[0] ??
    null
  );
}

function backgroundImageIn(
  box: Element,
): { element: Element; url: string } | null {
  for (const element of selectWithSelf(box, '[style*="background"]')) {
    const url = (element as HTMLElement).style.backgroundImage.match(
      /url\(["']?(.*?)["']?\)/,
    )?.[1];
    if (url && isPreviewImageUrl(url)) return { element, url };
  }
  return null;
}

/**
 * X の閲覧の警告で隠されているか。警告は箱の祖先にぼかしを掛ける。アプリの画像ぼかしは箱の内側
 * （箱そのものを含む）に付くため数えない。media_preview_target.ts の mcxPreviewIsHiddenByWarning と
 * 同じ考え方（inject は別エントリのため import できない）。
 */
function isHiddenByWarning(box: Element): boolean {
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

function videoPosterIn(box: Element): string | null {
  const posters = selectWithSelf(box, "video[poster]").map(
    (video) => video.getAttribute("poster") ?? "",
  );
  return posters.find(isPreviewImageUrl) ?? null;
}

/** 画像などのリンクをクリックしたときに先出しする画像の URL。無い・警告で隠れている場合は null。 */
export function previewImageForLink(link: Element): string | null {
  const poster = videoPosterIn(link);
  const found = poster
    ? { element: link, url: poster }
    : (largestImageIn(link) ?? backgroundImageIn(link));
  if (!found) return null;
  const box = found.element.closest(TWEET_PHOTO_SELECTOR) ?? link;
  return isHiddenByWarning(box) ? null : found.url;
}

/** 動画・GIF の再生ボタンを押したときに先出しする静止画の URL。無い・警告で隠れている場合は null。 */
export function previewImageForVideo(playButton: Element): string | null {
  // 旧 DOM はアプリのぼかしが videoPlayer に付くので、内側の previewInterstitial より先に選ぶ
  const player =
    playButton.closest(LEGACY_PLAYER_SELECTOR) ??
    playButton.closest(LEGACY_INTERSTITIAL_SELECTOR) ??
    window.__mcxXDom?.videoPlayerOf(playButton) ??
    playButton.closest(TWEET_PHOTO_SELECTOR);
  if (!player || isHiddenByWarning(player)) return null;
  const fiberPoster = () => {
    const poster = window.__mcxXDom?.videoInfoOf(player)?.poster;
    return poster && isPreviewImageUrl(poster) ? poster : null;
  };
  return (
    videoPosterIn(player) ??
    fiberPoster() ??
    largestImageIn(player)?.url ??
    backgroundImageIn(player)?.url ??
    null
  );
}

// --- 副作用（import 時に実行される IIFE） ---

(function () {
  // クリック時に毎回評価する（画面回転などで変わる複数カラム表示フラグへ追従するため）。
  function isPopupEnabled(kind: "image" | "video"): boolean {
    return isMediaPopupEnabled(kind, window.__multiColumnXConfig, {
      hasBridge: window.__mcxMediaPopupBridge !== undefined,
      multiColumnActive: window.__mcxMultiColumnActive,
    });
  }

  function tauriInvoke(cmd: string, args: Record<string, unknown>): void {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
    if (invoke) {
      invoke(cmd, args);
    }
  }

  // Android ネイティブブリッジ（addWebMessageListener）へ JSON 文字列でメッセージを送る。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function postBridgeMessage(
    bridge: { postMessage: (message: string) => void } | undefined,
    message: Record<string, unknown>,
  ): void {
    bridge?.postMessage(JSON.stringify(message));
  }

  function openPopup(url: string, previewImage: string | null): void {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
    const transport = chooseMediaPopupTransport({
      hasBridge: window.__mcxMediaPopupBridge !== undefined,
      hasInvoke: invoke !== undefined,
    });
    if (transport === "bridge") {
      // Android: 送信元カラムの特定と URL 検証はネイティブ／Rust 側で行う。
      postBridgeMessage(window.__mcxMediaPopupBridge, {
        type: "openMediaPopup",
        url,
      });
      return;
    }
    // webviewLabelCaller は渡さない。実際の送信元 WebView（呼び出し元）は
    // Rust 側が caller.label() で判定するため、JS が自己申告する必要も権限も無い。
    if (transport === "invoke") {
      tauriInvoke(
        OPEN_POPUP_WINDOW,
        previewImage ? { url, previewImage } : { url },
      );
    }
  }

  // 動画のページの URL は共有ハブが決める（新旧の DOM で特定の仕方が違う）。ポップアップが無効
  // （設定 OFF・1 列表示・ブリッジ無し）か、投稿を特定できないときは、傍受せずインライン再生に任せる
  function handleVideoPlay(
    playButton: Element,
    e: MouseEvent,
    resolveUrl: (hub: McxXDom) => string | null,
  ): boolean {
    if (!isPopupEnabled("video")) return false;
    const url = window.__mcxXDom ? resolveUrl(window.__mcxXDom) : null;
    if (!url) return false;
    e.preventDefault();
    e.stopPropagation();
    openPopup(url, previewImageForVideo(playButton));
    return true;
  }

  function handlePlayControl(playButton: Element, e: MouseEvent): boolean {
    return handleVideoPlay(playButton, e, (hub) =>
      playButton.matches('button[data-testid="playButton"]')
        ? hub.legacyVideoPageUrlOf(playButton)
        : hub.videoPageUrlFor(playButton),
    );
  }

  document.addEventListener(
    "click",
    function (e: MouseEvent) {
      const target = e.target as Element | null;
      if (!target) return;

      const videoPlayButton = window.__mcxXDom?.playButtonFromTarget(target);
      if (videoPlayButton && !videoPlayButton.closest("a")) {
        handlePlayControl(videoPlayButton, e);
        return;
      }

      // <a> に包まれていない playButton（インライン再生ボタン）を傍受する。
      const playButton = target.closest('button[data-testid="playButton"]');
      if (playButton && !playButton.closest("a")) {
        handlePlayControl(playButton, e);
        return;
      }

      const link = target.closest("a");
      if (!link) {
        // Android のタイムライン動画: サムネイル（再生ボタン外）のタップも再生ボタン扱いにする。
        // デスクトップの DOM では未検証のため、Android（mediaPopupRequiresMultiColumn）だけで行う。
        if (
          window.__multiColumnXConfig?.mediaPopupRequiresMultiColumn === true
        ) {
          const thumbPlayButton = findPlayButtonForMediaTap(target);
          if (thumbPlayButton) handlePlayControl(thumbPlayButton, e);
        }
        return;
      }

      if (link.hasAttribute("data-tv-navlink")) return;

      const href = link.getAttribute("href") ?? "";
      if (!href || href.startsWith("#") || href.startsWith("javascript:"))
        return;

      const kind = classifyMediaHref(href);
      if (!kind) return;
      if (!isPopupEnabled(kind)) return;

      e.preventDefault();
      e.stopPropagation();
      openPopup(resolveAbsolute(href), previewImageForLink(link));
    },
    true,
  );
})();
