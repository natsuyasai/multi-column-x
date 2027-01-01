// src-tauri/src/inject/_src/types.d.ts

declare global {
  interface MultiColumnXAPI {
    applyCustomCSS: (css: string) => void;
    triggerReload: (scrollToTop?: boolean) => void;
    recheckNgWords: () => void;
    /**
     * 通知・検索ページの常時監視（auto_reload.ts）を解除する。多重注入時に前回の監視を外すために使う。
     */
    disposeAutoReloadWatchers?: () => void;
    /**
     * 投稿カラム（/home）でインライン投稿フォーム以外を隠すスポットライトの再適用。
     * compose_only.ts が公開し、テストからの検証にも用いる。
     */
    applyComposeOnly?: () => void;
    /**
     * PC の投稿カラムと投稿ウィンドウで投稿欄以外を隠すスポットライトの再適用。
     * compose_spotlight.ts が公開し、テストからの検証にも用いる。
     */
    applyComposeSpotlight?: () => void;
    /** 投稿ウィンドウのページ遷移。compose_window.ts が公開し、テストで差し替える */
    navigateComposeWindow?: (url: string) => void;
  }

  interface MultiColumnXConfig {
    hideHeaderEnabled: boolean;
    hideTweetInputEnabled: boolean;
    showCustomMenu: boolean;
    visibleLinks: string[];
    smallImageEnabled: boolean;
    smallImageWidth: string;
    blurImageEnabled: boolean;
    blurImageAmount: string;
    hideAdEnabled: boolean;
    hideGrokButtonEnabled?: boolean;
    apiRateLimitMonitorEnabled?: boolean;
    imagePopupEnabled?: boolean;
    videoPopupEnabled?: boolean;
    mediaPreviewEnabled?: boolean;
    /** Android（mobile）の init script でだけ true。複数カラム表示中のみポップアップ傍受する。 */
    mediaPopupRequiresMultiColumn?: boolean;
    ngWords?: string[];
    globalNgWords?: string[];
    repostHiddenUserIds?: string[];
    globalRepostHiddenUserIds?: string[];
    whitelistEnabled?: boolean;
    whitelistWords?: string[];
    returnToLastReadEnabled?: boolean;
    scrollPosRestoreEnabled?: boolean;
    mobileSwipeAreaOffset?: number;
  }

  interface TauriCore {
    invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  }

  /** 動画のダウンロードの進捗。HLS は映像と音声で 2 ファイルになる。 */
  interface McxVideoDownloadProgress {
    fileIndex: number;
    fileCount: number;
    current: number;
    total: number | null;
    phase: "downloading" | "completed" | "failed";
  }

  interface TauriGlobal {
    core?: TauriCore;
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  }

  interface TauriInternalsMetadata {
    currentWindow?: { label: string };
    currentWebview?: { label: string };
  }

  interface TauriInternals {
    metadata?: TauriInternalsMetadata;
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  }

  // Android で MainActivity が addWebMessageListener で公開するネイティブブリッジ共通の形。
  // JS からは postMessage(JSON.stringify({ type, ... })) の形でメッセージを送る
  // （オリジンを X 系ドメインに限定するため addJavascriptInterface ではなく
  // addWebMessageListener を使っている。詳細は BridgeMessages.kt 参照）。
  interface McxPopupBridge {
    postMessage: (message: string) => void;
  }

  interface McxVideoDownloadBridge {
    postMessage: (message: string) => void;
  }

  // メディアのポップアップ要求用。{ type: "openMediaPopup", url } を送る。
  interface McxMediaPopupBridge {
    postMessage: (message: string) => void;
  }

  interface McxApiRateLimitBridge {
    postMessage: (message: string) => void;
  }

  interface TvAccountInfo {
    id: string;
    label: string;
    color: string;
  }

  // document.body の childList+subtree 監視を共有する単一 MutationObserver ハブ。
  // dom_observer.ts が公開する。詳細は同ファイルのコメント参照。
  interface McxDomObserver {
    subscribe: (callback: () => void) => () => void;
  }

  // inject の自前 UI 文言を ja/en で切り替える共有ハブ。i18n.ts が公開する。
  interface McxI18n {
    lang: string;
    t: (key: string, params?: Record<string, string | number>) => string;
    setLang: (lang: string) => void;
    apply: (el: Element, key: string, opts?: { attr?: string }) => void;
    onChange: (cb: (lang: string) => void) => () => void;
  }

  // X の要素（投稿・セル・タブ・レイアウトの枝など）を新旧 DOM の両方で特定する共有ハブ。
  // x_dom.ts が公開する。各エントリは独立した IIFE のため ES import で共有できない。
  type McxPostPart =
    | "promoted"
    | "social"
    | "author"
    | "time"
    | "text"
    | "attachments"
    | "counts"
    | "reply"
    | "tombstone";

  /** 仮想リストのセルを隠した理由（広告 / NG ワード）。印の属性が理由ごとに分かれる */
  type McxHideReason = "ad" | "ng";

  interface McxXDomPosts {
    POST_SELECTOR: string;
    postsIn: (root: ParentNode) => HTMLElement[];
    screenedPostsIn: (root: ParentNode) => HTMLElement[];
    postOf: (el: Element) => HTMLElement | null;
    statusIdOf: (post: Element) => string | null;
    statusPathOf: (post: Element) => string | null;
    labelledPart: (post: Element, suffix: McxPostPart) => HTMLElement | null;
    isPromoted: (post: Element) => boolean;
    socialContextHrefs: (post: Element) => string[];
    cellOf: (el: Element) => HTMLElement | null;
    cellsIn: (root: ParentNode) => HTMLElement[];
    timelineSection: (doc?: Document) => HTMLElement | null;
    statusIdFromLocation: (loc?: { pathname: string }) => string | null;
    isMediaViewerPathname: (pathname: string) => boolean;
    isMediaViewerOpen: (doc?: Document, loc?: { pathname: string }) => boolean;
    collapseCell: (cell: HTMLElement, reason: McxHideReason) => void;
    expandCell: (cell: HTMLElement, reason: McxHideReason) => void;
    isCellHidden: (el: Element) => boolean;
  }

  interface McxXDomTabs {
    TAB_SELECTOR: string;
    tabsIn: (root?: ParentNode) => HTMLElement[];
    selectedTab: (root?: ParentNode) => HTMLElement | null;
    tabLabel: (tab: Element) => string;
    isFollowingTab: (tab: Element) => boolean;
    tablistOf: (root?: ParentNode) => HTMLElement | null;
    newPostsButtonIn: (section: ParentNode) => HTMLButtonElement | null;
    findNewPostsButton: (section: ParentNode) => HTMLButtonElement | null;
    isRefreshClickTarget: (target: EventTarget | null) => boolean;
    isEditableTarget: (target: EventTarget | null) => boolean;
  }

  interface McxXDomLayout {
    mainNavs: (doc?: Document) => HTMLElement[];
    navBranches: (doc?: Document) => HTMLElement[];
    isBottomNavBranch: (branch: Element) => boolean;
    hasLegacyBottomBar: (doc?: Document) => boolean;
    fabIn: (branch: Element) => HTMLElement | null;
    headerTopRows: (
      doc?: Document,
      loc?: { pathname: string },
    ) => HTMLElement[];
    inlineComposers: (
      doc?: Document,
      loc?: { pathname: string },
    ) => HTMLElement[];
    rightSidebar: (doc?: Document) => HTMLElement | null;
    primaryColumn: (doc?: Document) => HTMLElement | null;
  }

  interface McxVideoVariant {
    contentType: string;
    url: string;
    bitrate?: number;
  }

  /** 動画の fiber の props から取った、再生と保存に必要な情報。 */
  interface McxVideoInfo {
    /** 保存に使う variants（HLS を含む）。無ければ mp4 の URL 1 本 */
    variants: McxVideoVariant[];
    /** 保存名に使う投稿 ID（content.tweetId、無ければ mediaPermalink の ID） */
    videoId: string | null;
    /** https://x.com/<user>/status/<id>/video/<n> */
    permalink: string | null;
    poster: string | null;
  }

  interface McxXDomMedia {
    isPhotoLink: (el: Element) => boolean;
    photoLinksIn: (root: ParentNode) => HTMLAnchorElement[];
    photoIndexOf: (link: Element) => number;
    videoPlayerOf: (node: Element) => HTMLElement | null;
    playButtonOf: (video: Element) => HTMLButtonElement | null;
    overlayButtonOf: (video: Element) => HTMLButtonElement | null;
    isPrePlay: (video: Element) => boolean;
    playButtonFromTarget: (node: Element) => HTMLButtonElement | null;
    playButtonForTap: (node: Element) => HTMLButtonElement | null;
    isOnPlayerControl: (node: Element) => boolean;
    isMediaViewerVideo: (video: Element) => boolean;
    quoteContainerOf: (el: Element) => HTMLElement | null;
    quotedStatusIdOf: (container: Element) => string | null;
    statusPathFor: (el: Element) => string | null;
    mediaIndexOf: (el: Element) => number;
    videoInfoOf: (start: Element) => McxVideoInfo | null;
    videoPageUrlFor: (el: Element) => string | null;
    isCardImage: (el: Element) => boolean;
    cardImagesIn: (root: ParentNode) => HTMLImageElement[];
    isInDock: (node: Element) => boolean;
  }

  /** 旧 DOM の動画の部品の props から取った、保存に必要な情報。 */
  interface McxLegacyVideoInfo {
    variants: McxVideoVariant[];
    videoId: string | null;
  }

  interface McxXDomLegacyMedia {
    legacyVideoInfoOf: (player: Element) => McxLegacyVideoInfo;
    legacyVideoPageUrlOf: (el: Element) => string | null;
  }

  interface McxXDom
    extends
      McxXDomPosts,
      McxXDomTabs,
      McxXDomLayout,
      McxXDomLegacyMedia,
      McxXDomMedia {}

  /** 投稿欄の状態。empty は本文が無く投稿ボタンも押せない。判定できないときは unknown */
  type McxComposerState = "empty" | "filled" | "unknown";

  // X の投稿欄と付属の画面を新旧 DOM の両方で特定する共有ハブ。compose_dom.ts が公開する。
  interface McxComposeDom {
    /** 投稿欄のあるページ（/home、/compose 配下、/i/foundmedia 配下）か */
    isComposerPath: (pathname: string) => boolean;
    /** 表示中のページが X の投稿欄のあるページか */
    isComposerPage: () => boolean;
    /** 表示中のページが、付属の画面をページとして開いたもの（/home 以外の投稿欄のページ）か */
    isAttachedPage: () => boolean;
    /** ダイアログの外で表示中の投稿欄 */
    inlineTextarea: () => HTMLElement | null;
    /** 投稿欄を含む表示中のダイアログ */
    dialogComposer: () => HTMLElement | null;
    composerState: () => McxComposerState;
    /** 付属の画面（ダイアログ・候補・メニュー・ページとして開く画面）が開いているか */
    hasOpenLayer: () => boolean;
  }

  interface McxMediaPreviewApi {
    id: string;
    onClosed: (requestId: number) => void;
    onPlaying: (requestId: number) => void;
    /** 全リスナーとタイマーを外す（テストの後始末用）。 */
    dispose: () => void;
  }

  interface McxMediaPreviewTouchApi {
    /** ビルド後の起動スクリプトに長押しの拡大表示が含まれるかを見分ける目印 */
    id: string;
    /** ネイティブが要求を受け付けて重ね表示を出した。応答待ちを表示中にする。 */
    onShown(requestId: number): void;
    onPlaying(requestId: number): void;
    onClosed(requestId: number): void;
    onPopupSelected(requestId: number): void;
    /** 全リスナーを外す（テストの後始末用）。 */
    dispose(): void;
  }

  interface Window {
    __multiColumnX: MultiColumnXAPI;
    __multiColumnXConfig?: MultiColumnXConfig;
    __TAURI__?: TauriGlobal;
    __TAURI_INTERNALS__?: TauriInternals;
    __mcxAccounts?: TvAccountInfo[];
    __mcxCurrentAccountId?: string;
    __mcxTargetHref?: string;
    /** 新しく開いた画像・動画のポップアップに先出しする画像（Linux のみ）。読み取ったら消す。 */
    __mcxPopupPreviewImage?: string;
    /** 画面外のカラムを閉じてよいかの問い合わせ（Linux のみ）。Rust が呼ぶ。読み込み前は null。 */
    __mcxColumnActivity?: () => {
      hasDraft: boolean;
      playingAudio: boolean;
    } | null;
    /** 画像・動画のポップアップの使い回し（Linux のみ）。Rust が呼ぶ。 */
    __mcxPopupReuse?: {
      /** 隠した直後に呼ばれる。次に使い回せる状態なら true、読み込み中なら "loading"（後でもう一度呼ぶ）。 */
      onHidden(): boolean | "loading";
      /** 使い回して href の画像・動画を表示する。previewImage は先に表示する画像（無ければ null）。 */
      open(request: { href: string; previewImage: string | null }): void;
    };
    /** ポップアップの動画の自動再生（popup_video_autoplay.ts）。使い回しで対象を切り替える。 */
    __mcxPopupVideoAutoplay?: {
      /** href が動画なら自動再生を始める。isStale が true の要素は切り替え前の表示として扱わない。 */
      start(
        href: string | undefined,
        isStale?: (element: Element) => boolean,
      ): void;
      /** 進行中の自動再生の監視・再試行・時限を取り消す。 */
      stop(): void;
    };
    __mcxVideoAutoplayStarted?: boolean;
    __mcxMediaviewerAutoplayStarted?: boolean;
    __mcxEscCloseEnabled?: boolean;
    __mcxPopupBridge?: McxPopupBridge;
    __mcxVideoDownloadBridge?: McxVideoDownloadBridge;
    __mcxApiRateLimitBridge?: McxApiRateLimitBridge;
    __mcxMediaPopupBridge?: McxMediaPopupBridge;
    /** ネイティブが配布する複数カラム表示フラグ（Android のみ。未設定は false 扱い）。 */
    __mcxMultiColumnActive?: boolean;
    __mobileTopInset?: number;
    __mobileBottomInset?: number;
    __xhrRateLimitPatched?: boolean;
    __mcxLoadingXhrPatched?: boolean;
    __mcxLoadingFetchPatched?: boolean;
    __fetchRateLimitPatched?: boolean;
    __mcxTimelineXhrListener?: (event: {
      type: "start" | "finish";
      id: number;
      /** finish のときの HTTP ステータス（error / abort / timeout は 0）。 */
      status?: number;
      /** finish のときの getAllResponseHeaders() の値。 */
      headersRaw?: string;
    }) => void;
    __mcxDomObserver?: McxDomObserver;
    __mcxXDom?: McxXDom;
    __mcxComposeDom?: McxComposeDom;
    /** Rust の起動スクリプトが定義する。PC の投稿カラムは column、投稿ウィンドウは window */
    __mcxComposeMode?: "column" | "window";
    /** 送信の開始と終了の通知先。compose_window.ts が定義する */
    __mcxComposeSendListener?: {
      sendStarted: () => void;
      sendFinished: () => void;
    };
    __mcxComposeSendPatched?: boolean;
    /** Rust が投稿ウィンドウを隠す直前に呼ぶ。compose_window.ts が定義する */
    __mcxComposeOnHidden?: () => void;
    /** Rust がピンの値の変更を知らせる受け口。compose_window.ts が定義する */
    __mcxOnComposeKeepOpenChanged?: (enabled: boolean) => void;
    /**
     * Rust がこのページで始めたダウンロードの進捗を知らせる受け口（PC のみ）。
     * カラムは video_long_press_menu.ts、ポップアップと投稿ウィンドウは popup_toolbar.ts が定義する
     */
    __mcxOnVideoDownloadProgress?: (progress: McxVideoDownloadProgress) => void;
    /**
     * ツールバーの高さ分だけページ下端の領域を空ける。popup_toolbar_space.ts が公開し、
     * 戻り値は解除関数。addEndSpace は、ページの末尾にも同じ高さの余白を足すかどうか。
     */
    __mcxReserveToolbarSpace?: (
      toolbar: Element,
      height: number,
      addEndSpace: boolean,
    ) => () => void;
    __mcxLang?: string;
    __mcxI18n?: McxI18n;
    /** ポップアップの起動スクリプトが拡大表示を有効にする目印。 */
    __mcxMediaPreviewEnabled?: boolean;
    /** 拡大表示が公開する操作。onClosed / onPlaying は本体（Rust）が呼ぶ。 */
    __mcxMediaPreview?: McxMediaPreviewApi;
    /** 拡大表示を要求してから閉じるまで true。auto_reload.ts が自動更新を持ち越す。 */
    __mcxMediaPreviewHold?: boolean;
    /** auto_reload.ts が自前の入力（キー・タッチ・クリック）を送っている間だけ true。利用者の入力と区別する。 */
    __mcxOwnInput?: boolean;
    /** auto_reload.ts が表示状態を偽装して visibilitychange を送っている間だけ true。 */
    __mcxFakingVisibility?: boolean;
    /** 動画の長押しメニューの情報。video_long_press_menu.ts が公開する。 */
    __mcxVideoMenuInfo?: { popupUrl: (element: Element) => string | null };
    /** Android のポップアップの起動スクリプトが、拡大表示を長押しで動かす目印。 */
    __mcxMediaPreviewAndroid?: boolean;
    /** Android のネイティブブリッジ（Kotlin の MEDIA_PREVIEW_BRIDGE_JS_NAME と一致させる）。 */
    __mcxMediaPreviewBridge?: { postMessage: (message: string) => void };
    /** 長押しの拡大表示が公開する操作。onPlaying / onClosed / onPopupSelected はネイティブが呼ぶ。 */
    __mcxMediaPreviewTouch?: McxMediaPreviewTouchApi;
    /** 拡大表示ウィンドウのページが公開する操作。media_preview_page.ts が公開する。 */
    __mcxPreviewPage?: import("./media_preview_page").McxPreviewPageApi;
  }
}

export {};
