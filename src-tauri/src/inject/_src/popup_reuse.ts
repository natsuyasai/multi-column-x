// src-tauri/src/inject/_src/popup_reuse.ts
// 画像・動画のポップアップの使い回し（Linux のみ）。閉じたウィンドウを隠して保持する間の
// 停止と、次に開くときのページ内の移動を受け持つ。window.__mcxPopupReuse は Rust が呼ぶ。
(function () {
  const TARGET_STORAGE_KEY = "mcx-popup-target";
  const COVER_ID = "mcx-popup-reuse-cover";
  const COVER_STYLE_ID = "mcx-popup-reuse-cover-style";
  const SPINNER_CLASS = "mcx-popup-reuse-spinner";
  const VIEWER_SELECTORS = [
    '[role="dialog"]',
    '[data-testid="swipe-to-dismiss"]',
  ];
  const viewerSelector = (child: string): string =>
    VIEWER_SELECTORS.map((viewer) => `${viewer} ${child}`).join(", ");
  const VIEWER_MEDIA_SELECTOR = `${viewerSelector("img")}, ${viewerSelector("video")}`;
  const VIEWER_BUTTON_SELECTOR = viewerSelector(
    'button[data-testid="playButton"]',
  );
  // 投稿者のアイコンや絵文字を表示の判定に含めないための下限。縦長の画像は幅が狭いので、長いほうの辺で見る
  const LARGE_MEDIA_SIDE_PX = 250;
  // 隠れているウィンドウでは requestAnimationFrame が止まるため、タイマーで見る
  const WATCH_INTERVAL_MS = 50;
  const SHOW_TIMEOUT_MS = 10000;
  // 下部バー（99999）の閉じるボタンは使えるようにする
  const COVER_Z_INDEX = 99998;

  // 見た目は拡大表示の待ち時間のスピナー（media_preview_spinner.ts）に合わせる
  const COVER_CSS = `
#${COVER_ID} { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; z-index: ${COVER_Z_INDEX}; color: rgb(113 118 123); font: 13px sans-serif; }
#${COVER_ID} .${SPINNER_CLASS} { box-sizing: border-box; width: 20px; height: 20px; border: 3px solid rgb(255 255 255 / 35%); border-top-color: #fff; border-radius: 50%; box-shadow: 0 0 0 2px rgb(0 0 0 / 50%); animation: mcx-popup-reuse-spin 1s linear infinite; }
@keyframes mcx-popup-reuse-spin { from { rotate: 0deg; } to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) { #${COVER_ID} .${SPINNER_CLASS} { animation: none; } }
`;

  let hidden = false;

  // 読み込み直すと起動スクリプトが最初の URL に戻すため、直近に開いた対象で上書きする。
  // 空文字列は隠している間の印。X が自分で読み込み直しても、見えないまま再生させない
  try {
    const saved = sessionStorage.getItem(TARGET_STORAGE_KEY);
    if (saved !== null) {
      window.__mcxTargetHref = saved;
      hidden = saved === "";
    }
  } catch {
    // ストレージを使えないページでは起動時の値のままにする
  }

  /** 読み込み直した後に使う対象を保存する。保存できなくても、読み込み直さない限り表示はできる。 */
  function saveTarget(href: string): void {
    try {
      sessionStorage.setItem(TARGET_STORAGE_KEY, href);
    } catch {
      // ストレージを使えないページでは、読み込み直すと最初の対象に戻る
    }
    window.__mcxTargetHref = href;
  }

  let watchInterval: ReturnType<typeof setInterval> | undefined;
  let showTimeout: ReturnType<typeof setTimeout> | undefined;

  function cancelWatch(): void {
    clearInterval(watchInterval);
    clearTimeout(showTimeout);
  }

  function pageBackground(): string {
    const color = document.body
      ? getComputedStyle(document.body).backgroundColor
      : "";
    const transparent =
      color === "" || color === "transparent" || color === "rgba(0, 0, 0, 0)";
    return transparent ? "#000" : color;
  }

  function showCover(): void {
    const root = document.documentElement;
    if (!root) return;
    if (!document.getElementById(COVER_STYLE_ID)) {
      const style = document.createElement("style");
      style.id = COVER_STYLE_ID;
      style.textContent = COVER_CSS;
      root.appendChild(style);
    }
    let cover = document.getElementById(COVER_ID);
    if (!cover) {
      cover = document.createElement("div");
      cover.id = COVER_ID;
      cover.setAttribute("role", "status");
      const spinner = document.createElement("div");
      spinner.className = SPINNER_CLASS;
      spinner.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      if (window.__mcxI18n) {
        window.__mcxI18n.apply(label, "popupReuse.loading");
      }
      cover.append(spinner, label);
      root.appendChild(cover);
    }
    cover.style.backgroundColor = pageBackground();
  }

  function hideCover(): void {
    document.getElementById(COVER_ID)?.remove();
  }

  /** 画面の中にあるか。カルーセルの隣の画像のように画面の外にあるものは含めない。 */
  function isInViewport(rect: DOMRect): boolean {
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return (
      x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight
    );
  }

  function sourceOf(element: Element): string {
    const media = element as HTMLImageElement | HTMLVideoElement;
    return media.currentSrc || media.src;
  }

  /** ビューアの画面内にある大きい画像・動画。 */
  function displayedMedia(): Element[] {
    return Array.from(document.querySelectorAll(VIEWER_MEDIA_SELECTOR)).filter(
      (element) => {
        const rect = element.getBoundingClientRect();
        return (
          Math.max(rect.width, rect.height) > LARGE_MEDIA_SIDE_PX &&
          isInViewport(rect)
        );
      },
    );
  }

  function isLoaded(element: Element): boolean {
    if (element instanceof HTMLImageElement) {
      return element.complete && element.naturalWidth > 0;
    }
    return (
      (element as HTMLVideoElement).readyState >=
      HTMLMediaElement.HAVE_CURRENT_DATA
    );
  }

  function watchShown(previous: Map<Element, string>): void {
    watchInterval = setInterval(() => {
      const shown = displayedMedia().some(
        (element) =>
          previous.get(element) !== sourceOf(element) && isLoaded(element),
      );
      if (!shown) return;
      cancelWatch();
      hideCover();
    }, WATCH_INTERVAL_MS);
    showTimeout = setTimeout(() => {
      cancelWatch();
      hideCover();
      location.reload();
    }, SHOW_TIMEOUT_MS);
  }

  function isXHost(hostname: string): boolean {
    return ["x.com", "twitter.com"].some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );
  }

  function isLoginPath(pathname: string): boolean {
    return ["/login", "/i/flow", "/account"].some(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    );
  }

  function hasDraft(): boolean {
    const editors = document.querySelectorAll(
      '[contenteditable]:not([contenteditable="false"])',
    );
    const textareas = document.querySelectorAll("textarea");
    return (
      Array.from(editors).some((editor) => editor.textContent?.trim()) ||
      Array.from(textareas).some((textarea) => textarea.value.trim()) ||
      document.querySelector('[data-testid="attachments"]') !== null
    );
  }

  function isPageReady(): boolean {
    return (
      document.readyState === "complete" &&
      document.querySelector('article, [role="dialog"]') !== null
    );
  }

  /** 次に使い回せるか。X のページは開いてから 7〜11 秒ほど読み込み中なので、その間は答えを保留する。 */
  function keepState(): boolean | "loading" {
    if (!isXHost(location.hostname) || isLoginPath(location.pathname)) {
      return false;
    }
    if (hasDraft()) return false;
    return isPageReady() || "loading";
  }

  function pauseAll(): void {
    document
      .querySelectorAll<HTMLMediaElement>("video, audio")
      .forEach((media) => media.pause());
  }

  // X が後から再生を始めても、隠れている間はすぐに止める（play は伝播しないため capture で受ける）
  document.addEventListener(
    "play",
    (event) => {
      if (hidden && event.target instanceof HTMLMediaElement) {
        event.target.pause();
      }
    },
    true,
  );

  // 読み込み中は、終わるまで Rust が繰り返し呼ぶ（何度呼んでも同じ結果になるようにする）
  function onHidden(): boolean | "loading" {
    cancelWatch();
    hidden = true;
    pauseAll();
    window.__mcxPopupVideoAutoplay?.stop();
    saveTarget("");
    // 次に表示した瞬間に前回の内容が見えないよう、隠している間に覆っておく
    showCover();
    return keepState();
  }

  function open(href: string): void {
    cancelWatch();
    hidden = false;
    saveTarget(href);
    showCover();

    // twitter.com と x.com の違いで別オリジンにならないよう、パスで移動する
    const url = new URL(href, location.origin);
    const moves = url.pathname !== location.pathname;
    // 移動しない場合は表示中の内容がそのまま対象なので、前回の内容として控えない
    const previous = new Map<Element, string>();
    const previousButtons = new Set<Element>();
    if (moves) {
      displayedMedia().forEach((element) =>
        previous.set(element, sourceOf(element)),
      );
      document.querySelectorAll(VIEWER_BUTTON_SELECTOR).forEach((button) => {
        if (isInViewport(button.getBoundingClientRect())) {
          previousButtons.add(button);
        }
      });
      // X のルーターは popstate で描き直す
      history.pushState({}, "", url.pathname + url.search);
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    }
    window.__mcxPopupVideoAutoplay?.start(
      href,
      (element) =>
        previousButtons.has(element) ||
        (previous.has(element) && previous.get(element) === sourceOf(element)),
    );
    watchShown(previous);
  }

  window.__mcxPopupReuse = { onHidden, open };
})();
