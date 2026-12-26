// src-tauri/src/inject/_src/video_long_press_menu.ts
// column WebView上で動画要素を長押し、またはPCでは右クリック（いずれも contextmenu イベント）
// した際に独自メニューを表示する。desktop/mobile 共通で注入される。
// 「動画をダウンロード」は Android ではブリッジ window.__mcxVideoDownloadBridge へ委譲し、
// desktop（ブリッジ無し）では Rust コマンド download_video を invoke する。
// desktop の進捗は自 WebView 宛てのイベント video-download-progress で受け取り、
// カラム下端のトーストに表示する。
// 「動画をポップアップで表示」は desktop では videoPopupEnabled 設定だけで決まる。Android では
// 設定 ON かつ複数カラム表示中（window.__mcxMultiColumnActive）かつブリッジ有りのときだけ表示し、
// 要求はブリッジ window.__mcxMediaPopupBridge へ送る。
// メニュー描画パターンは context_menu.ts を踏襲する。

// 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で設定する。ハブ未ロード時はキー文字列を表示する。
// 表示済みの要素の文言は、言語切替時に再適用できるよう apply で設定する。
function applyText(el: Element, key: string): void {
  if (window.__mcxI18n) window.__mcxI18n.apply(el, key);
  else el.textContent = key;
}

function tr(key: string, params?: Record<string, string | number>): string {
  return window.__mcxI18n?.t(key, params) ?? key;
}

const VIDEO_PLAYER_SELECTOR = '[data-testid="videoComponent"]';

/** クリック位置にメニューを置き、はみ出す軸は反転する。反転しても収まらなければ表示域内へ寄せる。 */
export function computeLongPressMenuPosition(
  click: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const place = (at: number, size: number, limit: number): number => {
    if (at + size <= limit) return at;
    if (at - size >= 0) return at - size;
    return Math.max(0, limit - size);
  };
  return {
    left: place(click.x, menu.width, viewport.width),
    top: place(click.y, menu.height, viewport.height),
  };
}

/** 動画の表示ページの URL。投稿を特定できなければ null。 */
export function resolveLongPressVideoPageUrl(el: Element): string | null {
  const hub = window.__mcxXDom;
  if (!hub) return null;
  // 旧 DOM の動画部品は、新しい画面向けの特定を通さない
  const url = el.closest(VIDEO_PLAYER_SELECTOR)
    ? null
    : hub.videoPageUrlFor(el);
  return url ?? hub.legacyVideoPageUrlOf(el);
}

export interface LongPressMediaPopupGateConfig {
  imagePopupEnabled?: boolean;
  videoPopupEnabled?: boolean;
  /** Android（mobile）の init script でだけ true が埋め込まれる。デスクトップでは undefined。 */
  mediaPopupRequiresMultiColumn?: boolean;
}

/**
 * ポップアップ表示を有効にするかを返す。image_popup.ts の isMediaPopupEnabled と同じ仕様の独立実装
 * （inject 間は import できないため複製。食い違いは同期テストが検出する）。
 */
export function isLongPressMediaPopupEnabled(
  kind: "image" | "video",
  config: LongPressMediaPopupGateConfig | undefined,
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

export type LongPressPopupTransport = "bridge" | "invoke" | "none";

/** ポップアップ要求の送信経路を選ぶ。Android ブリッジがあれば優先し、無ければ invoke、どちらも無ければ none。 */
export function chooseLongPressPopupTransport(env: {
  hasBridge: boolean;
  hasInvoke: boolean;
}): LongPressPopupTransport {
  if (env.hasBridge) return "bridge";
  return env.hasInvoke ? "invoke" : "none";
}

// --- 動画ダウンロード（desktop）の純粋関数 ---

export type LongPressDownloadTransport = "bridge" | "invoke" | "none";

/** 送信経路を選ぶ。Android ブリッジがあれば常に優先し、無ければ invoke、どちらも無ければ none。 */
export function chooseLongPressDownloadTransport(env: {
  hasBridge: boolean;
  hasInvoke: boolean;
}): LongPressDownloadTransport {
  if (env.hasBridge) return "bridge";
  return env.hasInvoke ? "invoke" : "none";
}

export interface LongPressDownloadProgress {
  fileIndex: number;
  fileCount: number;
  current: number;
  total: number | null;
  phase: "downloading" | "completed" | "failed";
}

/**
 * 進捗イベントからトースト文言を組み立てる。
 * popup_toolbar.ts の formatVideoDownloadProgressText と同じ組み立て（同期すること）。
 */
export function formatLongPressDownloadText(
  payload: LongPressDownloadProgress,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const { fileIndex, fileCount, current, total, phase } = payload;
  const fileLabel = fileCount > 1 ? ` (${fileIndex}/${fileCount})` : "";
  if (phase === "completed") {
    return t("popupToolbar.download.completed", { file: fileLabel });
  }
  if (phase === "failed") {
    return t("popupToolbar.download.failed", { file: fileLabel });
  }
  if (total === null) {
    return t("popupToolbar.download.downloading", { file: fileLabel });
  }
  const percent = total === 0 ? 0 : Math.floor((current / total) * 100);
  return t("popupToolbar.download.downloadingPercent", {
    file: fileLabel,
    percent,
  });
}

/** 完了・失敗のトーストは自動で消す。ダウンロード中は消さない。 */
export function shouldAutoDismissLongPressToast(
  phase: LongPressDownloadProgress["phase"],
): boolean {
  return phase !== "downloading";
}

(function () {
  const OPEN_POPUP_WINDOW = "open_popup_window";
  const DOWNLOAD_VIDEO = "download_video";
  // イベント名定数の一覧は src/constants/ipc.ts の IPC_EVENTS を参照
  const VIDEO_DOWNLOAD_PROGRESS = "video-download-progress";
  const DOWNLOAD_TOAST_ID = "tv-video-download-toast";
  const DOWNLOAD_TOAST_DISMISS_DELAY_MS = 3000;

  let toastEl: HTMLDivElement | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let lastDownloadPhase: LongPressDownloadProgress["phase"] | null = null;

  function clearToastTimer(): void {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function hideDownloadToast(): void {
    clearToastTimer();
    toastEl?.remove();
    toastEl = null;
  }

  // Tauri IPC の invoke（v2 の core.invoke、無ければ旧形式）。無い環境では undefined。
  function resolveInvoke() {
    return window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
  }

  const DOWNLOAD_TOAST_STYLE = [
    "position: fixed",
    "bottom: 24px",
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 2147483647",
    "pointer-events: none",
    "background: #15202b",
    "color: #e7e9ea",
    "border: 1px solid #38444d",
    "border-radius: 8px",
    "padding: 8px 16px",
    "font-family: sans-serif",
    "font-size: 14px",
    "line-height: 1.4",
    "max-width: calc(100% - 32px)",
    "box-shadow: 0 4px 16px rgba(0,0,0,0.5)",
    "text-align: center",
  ].join(";");

  const MENU_ITEM_STYLE = ["padding: 8px 16px", "cursor: pointer"].join(";");

  function buildMenuStyle(x: number, y: number): string {
    return [
      "position: fixed",
      `left: ${x}px`,
      `top: ${y}px`,
      "z-index: 2147483647",
      "background: #15202b",
      "border: 1px solid #38444d",
      "border-radius: 6px",
      "padding: 4px 0",
      "box-sizing: border-box",
      "width: max-content",
      "max-width: 100%",
      "min-width: min(200px, 100%)",
      "box-shadow: 0 4px 16px rgba(0,0,0,0.5)",
      "font-family: sans-serif",
      "font-size: 14px",
      "color: #e7e9ea",
    ].join(";");
  }

  function createDownloadToastElement(): HTMLDivElement {
    const el = document.createElement("div");
    el.id = DOWNLOAD_TOAST_ID;
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.style.cssText = DOWNLOAD_TOAST_STYLE;
    return el;
  }

  function showDownloadToast(text: string, autoDismiss: boolean): void {
    clearToastTimer();
    if (!toastEl || !toastEl.isConnected) {
      toastEl =
        (document.getElementById(DOWNLOAD_TOAST_ID) as HTMLDivElement | null) ??
        createDownloadToastElement();
      document.documentElement.appendChild(toastEl);
    }
    // 言語切替の再適用で補間が失われるため apply() は使わず、textContent に直接設定する。
    toastEl.textContent = text;
    if (autoDismiss) {
      toastTimer = setTimeout(
        hideDownloadToast,
        DOWNLOAD_TOAST_DISMISS_DELAY_MS,
      );
    }
  }

  function onDownloadInvokeRejected(err: unknown): void {
    console.error("[video_long_press_menu]", err);
    // 失敗イベント（ファイル番号付き）を優先する
    if (lastDownloadPhase === "failed") return;
    lastDownloadPhase = "failed";
    showDownloadToast(tr("popupToolbar.download.failed", { file: "" }), true);
  }

  // 進捗は自 WebView 宛てのイベントだけを購読する。既定 target は他 WebView 宛ての emit も
  // 受け取ってしまうため、ラベルが取れないときは購読しない。
  function startDownloadProgressListener(): void {
    const listen = window.__TAURI__?.event?.listen;
    const ownLabel =
      window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label;
    if (!listen || !ownLabel) return;
    listen<LongPressDownloadProgress>(
      VIDEO_DOWNLOAD_PROGRESS,
      function (e) {
        lastDownloadPhase = e.payload.phase;
        showDownloadToast(
          formatLongPressDownloadText(e.payload, tr),
          shouldAutoDismissLongPressToast(e.payload.phase),
        );
      },
      { target: ownLabel },
    ).catch(function (err: unknown) {
      console.error("[video_long_press_menu]", err);
    });
  }
  startDownloadProgressListener();

  let menu: HTMLDivElement | null = null;

  function removeMenu(): void {
    if (menu) {
      menu.remove();
      menu = null;
    }
  }

  // ページの移動（戻る操作・URL の変化・非表示）でメニューを閉じる。
  // 履歴フックはここで 1 回だけ包み、元の関数へ this・引数・戻り値をそのまま渡す。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function closeMenuOnNavigation(
    isOpen: () => boolean,
    close: () => void,
  ): void {
    const closeIfOpen = (): void => {
      if (isOpen()) close();
    };
    window.addEventListener("popstate", closeIfOpen);
    window.addEventListener("pagehide", closeIfOpen);
    document.addEventListener("visibilitychange", () => {
      // 通知の自動更新は、表示状態を偽装してこのイベントを送る（auto_reload.ts）
      if (window.__mcxFakingVisibility) return;
      if (document.visibilityState === "hidden") closeIfOpen();
    });
    for (const name of ["pushState", "replaceState"] as const) {
      const original = history[name];
      history[name] = function (
        this: History,
        ...args: Parameters<History["pushState"]>
      ) {
        const before = location.href;
        const result = original.apply(this, args);
        if (location.href !== before) closeIfOpen();
        return result;
      };
    }
  }

  closeMenuOnNavigation(() => menu !== null, removeMenu);

  // Android ネイティブブリッジ（addWebMessageListener で公開される postMessage）へ、
  // 種類（type）と内容を含む JSON 文字列としてメッセージを送る。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function postBridgeMessage(
    bridge: { postMessage: (message: string) => void } | undefined,
    message: Record<string, unknown>,
  ): void {
    bridge?.postMessage(JSON.stringify(message));
  }

  // ダウンロードする動画の variants と保存名。旧 DOM は再生部品の props、新しい画面は fiber の children.props
  function findVideoDownloadInfo(
    videoEl: Element,
  ): { variants: McxVideoVariant[]; suggestedFileName: string } | null {
    const hub = window.__mcxXDom;
    if (!hub) return null;
    const legacy = hub.legacyVideoInfoOf(videoEl);
    const info = legacy.variants.length > 0 ? legacy : hub.videoInfoOf(videoEl);
    if (!info || info.variants.length === 0) return null;
    return { variants: info.variants, suggestedFileName: info.videoId ?? "" };
  }

  function requestVideoDownload(videoEl: Element): void {
    const download = findVideoDownloadInfo(videoEl);
    if (!download) return;
    const { variants, suggestedFileName } = download;
    const invoke = resolveInvoke();
    const transport = chooseLongPressDownloadTransport({
      hasBridge: window.__mcxVideoDownloadBridge !== undefined,
      hasInvoke: invoke !== undefined,
    });
    if (transport === "bridge") {
      // Android: 従来どおりネイティブへ委譲する（進捗と結果は Android の通知）
      postBridgeMessage(window.__mcxVideoDownloadBridge, {
        type: "downloadVideo",
        payload: JSON.stringify({ variants, suggestedFileName }),
      });
      return;
    }
    if (transport === "invoke" && invoke) {
      lastDownloadPhase = null;
      try {
        invoke(DOWNLOAD_VIDEO, { variants, suggestedFileName }).catch(
          onDownloadInvokeRejected,
        );
      } catch (err) {
        onDownloadInvokeRejected(err); // 同期 throw も漏らさない
      }
    }
  }

  // メニュー表示時（createMenu 実行時）に評価する。回転などで変わる複数カラム表示フラグへ追従する。
  function isLongPressVideoPopupEnabled(): boolean {
    return isLongPressMediaPopupEnabled("video", window.__multiColumnXConfig, {
      hasBridge: window.__mcxMediaPopupBridge !== undefined,
      multiColumnActive: window.__mcxMultiColumnActive,
    });
  }

  function tauriInvoke(cmd: string, args: Record<string, unknown>): void {
    const invoke = resolveInvoke();
    if (invoke) {
      invoke(cmd, args);
    }
  }

  function openLongPressPopup(url: string): void {
    const invoke = resolveInvoke();
    const transport = chooseLongPressPopupTransport({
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

  function requestVideoPopup(videoEl: Element): void {
    videoEl.querySelector("video")?.pause();
    const url = resolveLongPressVideoPageUrl(videoEl);
    if (url) openLongPressPopup(url);
  }

  // 長押しの拡大表示（別の inject エントリ）がメニューの項目を決めるための受け口。
  // inject のエントリ間は import できないため window に置く
  window.__mcxVideoMenuInfo = {
    popupUrl: (element) =>
      isLongPressVideoPopupEnabled()
        ? resolveLongPressVideoPageUrl(element)
        : null,
  };

  function createMenuItem(
    textKey: string,
    onSelect: () => void,
  ): HTMLDivElement {
    const item = document.createElement("div");
    applyText(item, textKey);
    item.style.cssText = MENU_ITEM_STYLE;
    item.addEventListener("mouseenter", () => {
      item.style.background = "#1d9bf0";
    });
    item.addEventListener("mouseleave", () => {
      item.style.background = "";
    });
    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeMenu();
      onSelect();
    });
    return item;
  }

  function createMenu(x: number, y: number, videoEl: Element): void {
    removeMenu();

    const el = document.createElement("div");
    el.id = "tv-video-long-press-menu";
    el.style.cssText = buildMenuStyle(x, y);

    el.appendChild(
      createMenuItem("videoMenu.download", () => {
        requestVideoDownload(videoEl);
      }),
    );

    if (isLongPressVideoPopupEnabled()) {
      el.appendChild(
        createMenuItem("videoMenu.popup", () => {
          requestVideoPopup(videoEl);
        }),
      );
    }

    document.documentElement.appendChild(el);
    menu = el;

    const rect = el.getBoundingClientRect();
    const { left, top } = computeLongPressMenuPosition(
      { x, y },
      { width: rect.width, height: rect.height },
      {
        // スクロールバーの下に隠れないよう clientWidth/Height を使う
        width: document.documentElement.clientWidth || window.innerWidth,
        height: document.documentElement.clientHeight || window.innerHeight,
      },
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  document.addEventListener(
    "contextmenu",
    function (e: MouseEvent) {
      const target = e.target as Element | null;
      if (!target) return;
      // 新しい X の画面は video の親が動画プレイヤー（動画も GIF も同じ形）
      const videoEl =
        target.closest(VIDEO_PLAYER_SELECTOR) ??
        window.__mcxXDom?.videoPlayerOf(target);
      if (!videoEl) return;

      e.preventDefault();
      e.stopPropagation();
      createMenu(e.clientX, e.clientY, videoEl);
    },
    true,
  );

  document.addEventListener(
    "click",
    function () {
      removeMenu();
    },
    true,
  );

  document.addEventListener(
    "contextmenu",
    function () {
      removeMenu();
    },
    false,
  );
})();
