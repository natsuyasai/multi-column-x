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

  function openPopup(url: string): void {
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
    if (transport === "invoke") tauriInvoke(OPEN_POPUP_WINDOW, { url });
  }

  // 動画のページの URL は共有ハブが決める（新旧の DOM で特定の仕方が違う）。ポップアップが無効
  // （設定 OFF・1 列表示・ブリッジ無し）か、投稿を特定できないときは、傍受せずインライン再生に任せる
  function handleVideoPlay(
    e: MouseEvent,
    resolveUrl: (hub: McxXDom) => string | null,
  ): boolean {
    if (!isPopupEnabled("video")) return false;
    const url = window.__mcxXDom ? resolveUrl(window.__mcxXDom) : null;
    if (!url) return false;
    e.preventDefault();
    e.stopPropagation();
    openPopup(url);
    return true;
  }

  function handlePlayControl(playButton: Element, e: MouseEvent): boolean {
    return handleVideoPlay(e, (hub) =>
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
      openPopup(resolveAbsolute(href));
    },
    true,
  );
})();
