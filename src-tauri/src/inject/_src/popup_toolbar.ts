// src-tauri/src/inject/_src/popup_toolbar.ts
// コマンド名定数の一覧は constants.ts を参照
const SWITCH_POPUP_SESSION = "switch_popup_session";
const CLOSE_POPUP_WINDOW = "close_popup_window";
const DOWNLOAD_VIDEO = "download_video";
const REPORT_OFFICIAL_SETTINGS = "report_official_settings";
// イベント名定数の一覧は src/constants/ipc.ts の IPC_EVENTS を参照
const VIDEO_DOWNLOAD_PROGRESS = "video-download-progress";

// 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で取得する。ハブ未ロード時はキー文字列を返す。
function tr(key: string, params?: Record<string, string | number>): string {
  return window.__mcxI18n?.t(key, params) ?? key;
}
// 静的な要素の文言は、言語切替時に再適用できるよう apply で設定する。
function applyText(el: Element, key: string): void {
  if (window.__mcxI18n) window.__mcxI18n.apply(el, key);
  else el.textContent = key;
}

// src/constants/ipc.ts の OFFICIAL_SETTINGS_WHITELIST_KEYS と同じ値を維持すること。
// inject スクリプトは ES module import が使えない制約により、独立定義が必要。
const OFFICIAL_SETTINGS_WHITELIST_KEYS = [
  "themeColor",
  "highContrastEnabled",
  "reducedMotionEnabled",
  "shouldAutoPlayGif",
  "shouldAutoTagLocation",
  "showTweetMediaDetailDrawer",
  "autoPollNewTweets",
];

interface VideoDownloadProgressPayload {
  fileIndex: number;
  fileCount: number;
  current: number;
  total: number | null;
  phase: "downloading" | "completed" | "failed";
}

/**
 * 動画ダウンロード進捗イベントのペイロードから、ツールバーに表示するテキストを組み立てる。
 * - "downloading": total が分かればパーセンテージを表示、不明なら省略する。
 * - "completed" / "failed": その旨のテキストを表示する。
 * - fileCount > 1 の場合（HLSの映像+音声）は "(fileIndex/fileCount)" を併記する。
 * video_long_press_menu.ts の formatLongPressDownloadText と同じ組み立て（同期すること）。
 */
export function formatVideoDownloadProgressText(
  payload: VideoDownloadProgressPayload,
): string {
  const { fileIndex, fileCount, current, total, phase } = payload;
  const fileLabel = fileCount > 1 ? ` (${fileIndex}/${fileCount})` : "";

  if (phase === "completed")
    return tr("popupToolbar.download.completed", { file: fileLabel });
  if (phase === "failed")
    return tr("popupToolbar.download.failed", { file: fileLabel });

  if (total === null)
    return tr("popupToolbar.download.downloading", { file: fileLabel });
  const percent = total === 0 ? 0 : Math.floor((current / total) * 100);
  return tr("popupToolbar.download.downloadingPercent", {
    file: fileLabel,
    percent,
  });
}

// 動画情報（variants）の抽出は image_popup.ts の extractQuotedTweetId と同じ
// React Fiber 解析パターンを使う。inject スクリプトはビルドエントリ間で ES module の
// import ができない構造のため（docs/development/inject-ipc-shortcuts-notes.md 参照）、
// このファイル内に独立実装する。

interface PopupVideoVariant {
  contentType: string;
  bitrate?: number;
  url: string;
}

interface PopupReactFiberNode {
  memoizedProps?: Record<string, unknown> | null;
  return?: PopupReactFiberNode | null;
}

function getPopupReactFiber(el: Element): PopupReactFiberNode | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  return key
    ? ((el as unknown as Record<string, unknown>)[key] as PopupReactFiberNode)
    : null;
}

function isPopupRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const VIDEO_PLAYER_SELECTOR = '[data-testid="videoComponent"]';

/**
 * 指定要素からReact Fiberの return チェーンを遡り、predicate を満たす最初の
 * memoizedProps を返す（最大50段）。
 */
function findAncestorProps(
  el: Element,
  predicate: (props: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  let fiber = getPopupReactFiber(el);
  let depth = 0;
  while (fiber && depth < 50) {
    const props = fiber.memoizedProps;
    if (isPopupRecord(props) && predicate(props)) {
      return props;
    }
    fiber = fiber.return ?? null;
    depth++;
  }
  return null;
}

/** VideoPlayerコンポーネントの variants（`{ type, src, bitrate }` 形式）を変換する。 */
function toPlayerVideoVariants(rawVariants: unknown[]): PopupVideoVariant[] {
  const variants: PopupVideoVariant[] = [];
  for (const raw of rawVariants) {
    if (!isPopupRecord(raw)) continue;
    const { type, src, bitrate } = raw;
    if (typeof type !== "string" || typeof src !== "string") continue;
    const variant: PopupVideoVariant = { contentType: type, url: src };
    if (typeof bitrate === "number") variant.bitrate = bitrate;
    variants.push(variant);
  }
  return variants;
}

/**
 * 新しい X の画面の動画プレイヤー（video の親）。メディアビューアの dialog の動画を、
 * 裏に残る投稿詳細の動画より優先する。
 */
function findNewVideoPlayer(): Element | null {
  const video =
    document.querySelector('[role="dialog"] video') ??
    document.querySelector("video");
  return video ? (window.__mcxXDom?.videoPlayerOf(video) ?? null) : null;
}

/** 新しい X の画面の動画の情報（fiber の children.props）。無ければ null。 */
function findNewVideoInfo(startEl?: Element | null): McxVideoInfo | null {
  const player = startEl ?? findNewVideoPlayer();
  return player ? (window.__mcxXDom?.videoInfoOf(player) ?? null) : null;
}

/**
 * 動画詳細ページのVideoPlayerコンポーネントから、React Fiber経由でvariants一覧を抽出する。
 * 旧 DOM は videoComponent の props、新しい画面は動画プレイヤーの fiber の children.props から取る。
 * 見つからなければ null（動画を一度も再生していない等でvideoComponentが未マウントの場合を含む）。
 */
function extractVideoVariantsFromPlayer(
  startEl?: Element | null,
): PopupVideoVariant[] | null {
  const el = startEl ?? document.querySelector(VIDEO_PLAYER_SELECTOR);
  if (el) {
    const props = findAncestorProps(el, (p) => Array.isArray(p.variants));
    const variants = props
      ? toPlayerVideoVariants(props.variants as unknown[])
      : [];
    if (variants.length > 0) return variants;
  }
  const info = findNewVideoInfo(startEl);
  return info && info.variants.length > 0 ? info.variants : null;
}

/** pathname が "/settings" で始まるかどうかを判定する（公式設定ページの検出用）。 */
export function isOfficialSettingsPagePath(pathname: string): boolean {
  return pathname.startsWith("/settings");
}

/** hostname が x.com / twitter.com またはそのサブドメインかどうかを判定する。 */
export function isXHostname(hostname: string): boolean {
  return (
    hostname === "x.com" ||
    hostname.endsWith(".x.com") ||
    hostname === "twitter.com" ||
    hostname.endsWith(".twitter.com")
  );
}

/**
 * 初期化スクリプトが埋め込んだアカウント一覧を取り出し、window から削除する。
 * ホストによる絞り込みは行わない（ツールバー自体を表示するかどうかの判定は
 * ホストに関わらず「アカウントが登録されているか」で行うため、生の値が必要）。
 */
export function readAndClearPopupAccounts(win: Window): TvAccountInfo[] {
  const accounts = win.__mcxAccounts ?? [];
  delete win.__mcxAccounts;
  return accounts;
}

/**
 * アカウント一覧を、X 系のページでなければ空配列にする。
 * 外部サイトのスクリプトにアカウント名等を渡さないための絞り込み。
 */
export function filterPopupAccountsByHostname(
  accounts: TvAccountInfo[],
  hostname: string,
): TvAccountInfo[] {
  return isXHostname(hostname) ? accounts : [];
}

/**
 * 初期化スクリプトが埋め込んだアカウント一覧を取り出し、window から削除したうえで、
 * X 系のページでなければ空配列を返す（外部サイトへアカウント情報を渡さないため）。
 */
export function takePopupAccounts(
  win: Window,
  hostname: string,
): TvAccountInfo[] {
  return filterPopupAccountsByHostname(
    readAndClearPopupAccounts(win),
    hostname,
  );
}

/** Cookie文字列から "night_mode" の値を読む。存在しなければ null（システム設定を使う状態）を返す。 */
export function readNightModeCookie(cookieString: string): string | null {
  const match = cookieString.match(/(?:^|; )night_mode=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : null;
}

/** VideoPlayerコンポーネントのprops（videoId: { id }）からツイートID相当の文字列を取得する。 */
function extractVideoIdFromPlayer(startEl?: Element | null): string | null {
  const el = startEl ?? document.querySelector(VIDEO_PLAYER_SELECTOR);
  const props = el
    ? findAncestorProps(
        el,
        (p) => isPopupRecord(p.videoId) && typeof p.videoId.id === "string",
      )
    : null;
  if (props) return (props.videoId as Record<string, unknown>).id as string;
  return findNewVideoInfo(startEl)?.videoId ?? null;
}

(function () {
  const rawAccounts = readAndClearPopupAccounts(window);
  const accounts = filterPopupAccountsByHostname(
    rawAccounts,
    location.hostname,
  );
  const currentAccountId: string = window.__mcxCurrentAccountId ?? "";
  const targetHref: string = window.__mcxTargetHref ?? "";
  const escCloseEnabled: boolean = window.__mcxEscCloseEnabled ?? true;
  const isOfficialSettingsPage = isOfficialSettingsPagePath(
    window.location.pathname,
  );

  if (document.getElementById("tv-popup-toolbar")) return;

  // ツールバー自体の表示可否は「アカウントが登録されているか」で判定する
  // （ホストによる絞り込み前）。X 以外のホストでもツールバー自体（閉じるボタン等）は
  // 必要なため、アカウント切替 UI の表示可否とは分けて判定する。
  if (rawAccounts.length === 0) return;

  // Tauri IPC の invoke（v2 の core.invoke、無ければ旧形式）。無い環境では undefined。
  function resolveInvoke() {
    return window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
  }

  // このポップアップ自身の WebView ラベル（取得できなければ空文字）。
  function ownWebviewLabel(): string {
    return window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label ?? "";
  }

  // ステータス表示用 span の共通スタイル。
  const STATUS_SPAN_STYLE =
    "margin-left: 8px; white-space: nowrap; color: #f4212e;";

  // ダウンロード・設定適用・終了ボタン共通のスタイル。
  const TOOLBAR_BUTTON_STYLE = [
    "background: #253341",
    "color: #e7e9ea",
    "border: 1px solid #38444d",
    "border-radius: 4px",
    "padding: 4px 8px",
    "font-size: 13px",
    "cursor: pointer",
    "margin-left: 8px",
    "white-space: nowrap",
  ].join(";");

  // 通知メッセージ（ダウンロード・設定適用）を自動で消すまでの時間（ms）。
  const FEEDBACK_CLEAR_DELAY_MS = 3000;

  // 対象リンクが現れるのを待つ最大時間（ms）。
  const AUTO_CLICK_TIMEOUT_MS = 10000;

  // 結果（成功したか）を onSettled に渡す。invoke が無い・同期で throw した場合も失敗として扱う。
  function tauriInvoke(
    cmd: string,
    args: Record<string, unknown>,
    onSettled?: (succeeded: boolean) => void,
  ): void {
    const invoke = resolveInvoke();
    if (!invoke) {
      onSettled?.(false);
      return;
    }
    const request = async (): Promise<unknown> => invoke(cmd, args);
    request().then(
      () => onSettled?.(true),
      (err: unknown) => {
        console.error("[popup_toolbar]", err);
        onSettled?.(false);
      },
    );
  }

  // Android ネイティブブリッジ（addWebMessageListener で公開される postMessage）へ、
  // 種類（type）と内容を含む JSON 文字列としてメッセージを送る。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function postBridgeMessage(
    bridge: { postMessage: (message: string) => void } | undefined,
    message: Record<string, unknown>,
  ): void {
    bridge?.postMessage(JSON.stringify(message));
  }

  const TOOLBAR_HEIGHT = 40;

  const toolbar = document.createElement("div");
  toolbar.id = "tv-popup-toolbar";
  toolbar.style.cssText = [
    "position: fixed",
    "bottom: 0",
    "left: 0",
    "width: 100%",
    "height: " + TOOLBAR_HEIGHT + "px",
    "z-index: 99999",
    "background: #15202b",
    "border-top: 1px solid #38444d",
    "display: flex",
    "align-items: center",
    "padding: 0 12px",
    "box-sizing: border-box",
    "font-family: sans-serif",
    "font-size: 13px",
    "color: #e7e9ea",
  ].join(";");

  // アカウント切替 UI（ラベル・select・option）は X 系ホストでのみ生成する。
  // 非対象ホストでは accounts が空になっている（takePopupAccounts 参照）ため、
  // ここで生成しなければページのスクリプトからアカウント名が読めることもない
  // （非表示にするだけでは DOM に残ってしまうため、生成自体を行わない）。
  let accountSwitcher: HTMLSpanElement | null = null;
  let accountSelect: HTMLSelectElement | null = null;

  if (accounts.length > 0) {
    const label = document.createElement("span");
    applyText(label, "popupToolbar.account");
    label.style.cssText = "margin-right: 8px; white-space: nowrap;";

    const select = document.createElement("select");
    select.style.cssText = [
      "background: #253341",
      "color: #e7e9ea",
      "border: 1px solid #38444d",
      "border-radius: 4px",
      "padding: 4px 8px",
      "font-size: 13px",
      "cursor: pointer",
      "max-width: 200px",
    ].join(";");

    accounts.forEach((account) => {
      const option = document.createElement("option");
      option.value = account.id;
      option.textContent = account.label;
      if (account.id === currentAccountId) {
        option.selected = true;
      }
      select.appendChild(option);
    });

    select.addEventListener("change", function () {
      const selectedId = select.value;
      const selectedAccount = accounts.find((a) => a.id === selectedId);
      if (!selectedAccount) return;
      // Android のネイティブ WebView には Tauri IPC が無いため、
      // addJavascriptInterface で公開されたブリッジを優先して使う。
      const androidBridge = window.__mcxPopupBridge;
      if (androidBridge) {
        postBridgeMessage(androidBridge, {
          type: "switchPopupSession",
          accountId: selectedAccount.id,
          url: window.location.href,
        });
        return;
      }
      // popupLabel は渡さない。実際の送信元 WebView（呼び出し元）は Rust 側が
      // caller.label() で判定するため、JS が自己申告する必要も権限も無い。
      tauriInvoke(SWITCH_POPUP_SESSION, {
        accountId: selectedAccount.id,
        url: window.location.href,
      });
    });

    accountSwitcher = label;
    accountSelect = select;
  }

  const downloadButton = document.createElement("button");
  downloadButton.type = "button";
  downloadButton.id = "tv-popup-download-button";
  applyText(downloadButton, "popupToolbar.downloadVideo");
  downloadButton.style.cssText = TOOLBAR_BUTTON_STYLE;

  const downloadStatus = document.createElement("span");
  downloadStatus.id = "tv-popup-download-status";
  downloadStatus.style.cssText = STATUS_SPAN_STYLE;

  // 保存要求を届ける手段（Android のネイティブブリッジ / desktop の Tauri IPC）があるか。
  function canRequestVideoDownload(): boolean {
    return (
      window.__mcxPopupBridge !== undefined || resolveInvoke() !== undefined
    );
  }

  /**
   * ダウンロードボタンの表示/非表示を、動画プレイヤーがDOM上に存在するかどうかで切り替える。
   * ポップアップで開かれるページは動画詳細ページとは限らないため、動画が無いページでは
   * ボタンを隠す。MutationObserver から初期化時・DOM変化のたびに呼ばれる想定。
   */
  function updateDownloadButtonVisibility(): void {
    // observer は明示的に disconnect しないため（下記コメント参照）、テストでは
    // vi.resetModules() のたびに前のテストの observer が残存し、jsdom 環境が
    // 破棄された後にコールバックが発火して document が undefined になりうる。
    // 実ブラウザではポップアップが閉じられるとJS実行コンテキストごと破棄されるため
    // 到達しないが、テストのノイズ防止のためガードする。
    if (typeof document === "undefined") return;
    const hasVideo = extractVideoVariantsFromPlayer() !== null;
    // 投稿ウィンドウの投稿欄のページは裏のタイムラインを隠しているだけなので、その動画には反応しない
    const onHiddenTimeline =
      window.__mcxComposeMode === "window" &&
      window.__mcxComposeDom?.isComposerPage() === true;
    downloadButton.style.display =
      hasVideo && !onHiddenTimeline && canRequestVideoDownload() ? "" : "none";
  }

  // 表示を差し替えたら前の消去タイマーを取り消す（新しい表示を途中で消さないため）。
  let downloadFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

  function setDownloadStatus(message: string, autoClear: boolean): void {
    clearTimeout(downloadFeedbackTimer);
    downloadStatus.textContent = message;
    if (!autoClear) return;
    downloadFeedbackTimer = setTimeout(() => {
      downloadStatus.textContent = "";
    }, FEEDBACK_CLEAR_DELAY_MS);
  }

  // 現在のダウンロードで最後に受け取った進捗。
  let lastDownloadPhase: VideoDownloadProgressPayload["phase"] | null = null;

  function onDownloadSettled(succeeded: boolean): void {
    downloadButton.disabled = false;
    // 失敗の進捗（ファイル番号付き）が表示済みなら、そちらを優先する
    if (succeeded || lastDownloadPhase === "failed") return;
    setDownloadStatus(tr("popupToolbar.download.failed", { file: "" }), true);
  }

  downloadButton.addEventListener("click", function () {
    const variants = extractVideoVariantsFromPlayer();
    if (!variants) {
      setDownloadStatus(tr("popupToolbar.playBeforeDownload"), true);
      return;
    }
    const suggestedFileName = extractVideoIdFromPlayer() ?? "";
    // Android のネイティブ WebView には Tauri IPC が無いため、カラムの長押しメニューと
    // 同じ形（payload は JSON 文字列）でブリッジへ送り、同じ Rust の保存処理を使う。
    // 進捗と結果は Android の通知に出るため、ボタンは無効化しない。
    const androidBridge = window.__mcxPopupBridge;
    if (androidBridge) {
      postBridgeMessage(androidBridge, {
        type: "downloadVideo",
        payload: JSON.stringify({ variants, suggestedFileName }),
      });
      return;
    }
    downloadButton.disabled = true;
    lastDownloadPhase = null;
    tauriInvoke(
      DOWNLOAD_VIDEO,
      { variants, suggestedFileName },
      onDownloadSettled,
    );
  });

  const applySettingsButton = document.createElement("button");
  applySettingsButton.type = "button";
  applySettingsButton.id = "tv-popup-apply-settings-button";
  applyText(applySettingsButton, "popupToolbar.applyToColumns");
  applySettingsButton.style.cssText = downloadButton.style.cssText;
  applySettingsButton.style.display = isOfficialSettingsPage ? "" : "none";

  const applySettingsStatus = document.createElement("span");
  applySettingsStatus.id = "tv-popup-apply-settings-status";
  applySettingsStatus.style.cssText = STATUS_SPAN_STYLE;

  let applySettingsFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

  /** 適用の結果を一定時間だけ表示する。 */
  function showApplySettingsFeedback(message: string): void {
    clearTimeout(applySettingsFeedbackTimer);
    applySettingsStatus.textContent = message;
    applySettingsFeedbackTimer = setTimeout(() => {
      applySettingsStatus.textContent = "";
    }, FEEDBACK_CLEAR_DELAY_MS);
  }

  applySettingsButton.addEventListener("click", function () {
    const r = indexedDB.open("localforage");
    r.onsuccess = function (e) {
      const tx = (e.target as IDBOpenDBRequest).result.transaction(
        "keyvaluepairs",
        "readonly",
      );
      const g = tx.objectStore("keyvaluepairs").get("device:rweb.settings");
      g.onsuccess = function () {
        const value = g.result;
        if (!value || !value.local) {
          showApplySettingsFeedback(tr("popupToolbar.settingsNotFound"));
          return;
        }
        // ホワイトリストのフィールドのみ抽出して送信する。
        const whitelisted: Record<string, unknown> = {};
        OFFICIAL_SETTINGS_WHITELIST_KEYS.forEach(function (key) {
          if (Object.prototype.hasOwnProperty.call(value.local, key)) {
            whitelisted[key] = value.local[key];
          }
        });
        // 背景設定は Cookie "night_mode" 側で管理されているため、合わせて読み取り同梱する。
        const snapshot = JSON.stringify({
          local: whitelisted,
          nightMode: readNightModeCookie(document.cookie),
        });
        applySettingsButton.disabled = true;
        const onDone = function (succeeded: boolean) {
          applySettingsButton.disabled = false;
          showApplySettingsFeedback(
            tr(succeeded ? "popupToolbar.applied" : "popupToolbar.applyFailed"),
          );
        };
        // Android ブリッジ優先、その次に Tauri IPC。
        const androidBridge = window.__mcxPopupBridge;
        if (androidBridge) {
          postBridgeMessage(androidBridge, {
            type: "reportOfficialSettings",
            accountId: currentAccountId,
            snapshot,
          });
          onDone(true);
          return;
        }
        tauriInvoke(
          REPORT_OFFICIAL_SETTINGS,
          { accountId: currentAccountId, snapshot },
          onDone,
        );
      };
    };
  });

  const exitButton = document.createElement("button");
  exitButton.type = "button";
  exitButton.id = "tv-popup-exit-button";
  applyText(exitButton, "popupToolbar.exit");
  exitButton.style.cssText = downloadButton.style.cssText;
  exitButton.style.display = isOfficialSettingsPage ? "" : "none";

  exitButton.addEventListener("click", function () {
    const androidBridge = window.__mcxPopupBridge;
    if (androidBridge) {
      postBridgeMessage(androidBridge, { type: "closePopup" });
      return;
    }
    tauriInvoke(CLOSE_POPUP_WINDOW, {
      label: ownWebviewLabel(),
    });
  });

  if (accountSwitcher && accountSelect) {
    toolbar.appendChild(accountSwitcher);
    toolbar.appendChild(accountSelect);
  }
  toolbar.appendChild(downloadButton);
  toolbar.appendChild(downloadStatus);
  toolbar.appendChild(applySettingsButton);
  toolbar.appendChild(exitButton);
  toolbar.appendChild(applySettingsStatus);

  // 共有DOM監視ハブ(dom_observer.ts, window.__mcxDomObserver)経由でDOM変化を購読する。
  // ハブは document.body を childList+subtree で監視し、MutationRecordの詳細に依存
  // しないコールバックをrequestAnimationFrameで1フレームにまとめて配る。ハブが無い
  // 環境（単体テストや、注入順序が変わった場合等）では、フォールバックとして従来と
  // 同じdocument.bodyのchildList+subtree監視をこのファイル単独で行う。
  function subscribeDomChanges(callback: () => void): () => void {
    if (window.__mcxDomObserver) {
      return window.__mcxDomObserver.subscribe(callback);
    }
    const observer = new MutationObserver(callback);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  function inject() {
    const doInject = () => {
      document.body.appendChild(toolbar);
      // バーはページに重ねて描画するため、その分だけページ下端の領域を空ける。
      // X は body が画面の高さに固定されていて末尾の余白が効かないため、余白は X 以外でだけ足す。
      window.__mcxReserveToolbarSpace?.(
        toolbar,
        TOOLBAR_HEIGHT,
        !isXHostname(location.hostname),
      );
      updateDownloadButtonVisibility();

      // ポップアップで開かれるページは動画詳細ページとは限らないため、動画プレイヤーの
      // マウント/アンマウントを継続監視してボタンの表示状態を追従させる。ポップアップウィンドウが
      // 閉じられればJS実行コンテキストごと破棄されるため、明示的な購読解除は不要。
      subscribeDomChanges(() => {
        updateDownloadButtonVisibility();
      });
    };

    if (document.body) {
      doInject();
    } else {
      document.addEventListener("DOMContentLoaded", doInject);
    }
  }

  inject();

  const listen = window.__TAURI__?.event?.listen;
  if (listen) {
    // 既定 target（Any）は他 WebView 宛ての進捗（カラムのダウンロード）も受け取るため、自ラベルに限定する。
    const ownLabel = ownWebviewLabel();
    listen<VideoDownloadProgressPayload>(
      VIDEO_DOWNLOAD_PROGRESS,
      function (e) {
        lastDownloadPhase = e.payload.phase;
        setDownloadStatus(
          formatVideoDownloadProgressText(e.payload),
          e.payload.phase !== "downloading",
        );
      },
      ownLabel ? { target: ownLabel } : undefined,
    ).catch(function (err: unknown) {
      console.error("[popup_toolbar]", err);
    });
  }

  if (escCloseEnabled) {
    document.addEventListener("keydown", function (e: KeyboardEvent) {
      // 投稿ウィンドウの Esc は、閉じるかどうかの判定ごと compose_window.ts が受け持つ
      if (e.key === "Escape" && window.__mcxComposeMode !== "window") {
        tauriInvoke(CLOSE_POPUP_WINDOW, { label: ownWebviewLabel() });
      }
    });
  }

  // targetHref と一致する <a> をページロード後に自動クリックする
  if (!targetHref) return;

  function normalizeHref(href: string): string {
    try {
      const u = new URL(href, "https://x.com");
      return u.pathname + u.search;
    } catch {
      return href;
    }
  }

  function tryClick(root: Document): boolean {
    const targetPath = normalizeHref(targetHref);
    const links = root.querySelectorAll<HTMLAnchorElement>("a[href]");
    for (const link of links) {
      if (normalizeHref(link.getAttribute("href") ?? "") === targetPath) {
        link.click();
        return true;
      }
    }
    return false;
  }

  function watchAndClick(): void {
    if (tryClick(document)) return;
    const unsubscribe = subscribeDomChanges(() => {
      if (tryClick(document)) {
        unsubscribe();
      }
    });
    setTimeout(() => unsubscribe(), AUTO_CLICK_TIMEOUT_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchAndClick);
  } else {
    watchAndClick();
  }
})();
