(function () {
  const config = window.__multiColumnXConfig;
  if (!config?.blurImageEnabled) return;
  const BLUR_AMOUNT = config.blurImageAmount || "10px";

  // ボタンや指を離してから、長押しに伴う click を待つ時間
  const CLICK_SUPPRESS_RELEASE_MS = 400;

  const TOGGLE_ATTR = "data-mcx-blur-toggle";
  const TOGGLE_STATE_ATTR = "data-mcx-blur-state";
  const TOGGLE_TOUCH_ATTR = "data-mcx-blur-touch";
  const TOGGLE_SELECTOR = `[${TOGGLE_ATTR}]`;
  const TOGGLE_STYLE_ID = "multi-column-x-blur-toggle-style";
  // 見た目の円（span）は明るい画像でも暗い画像でも見分けられる配色にする。
  // Android は円の大きさを変えず、押せる範囲（button）だけを広げる。
  const TOGGLE_CSS = `
[${TOGGLE_ATTR}] { position: absolute; top: 4px; left: 4px; z-index: 10; width: 28px; height: 28px; margin: 0; padding: 0; border: 0; background: transparent; display: flex; align-items: center; justify-content: center; cursor: pointer; }
[${TOGGLE_ATTR}] > span { width: 28px; height: 28px; box-sizing: border-box; border-radius: 50%; border: 1px solid #fff; background: rgba(0, 0, 0, 0.75); color: #fff; display: flex; align-items: center; justify-content: center; }
[${TOGGLE_ATTR}]:hover > span { background: rgba(0, 0, 0, 0.9); }
[${TOGGLE_ATTR}]:active > span { background: #000; }
[${TOGGLE_ATTR}]:focus-visible { outline: none; }
[${TOGGLE_ATTR}]:focus-visible > span { outline: 2px solid #1d9bf0; outline-offset: 1px; }
[${TOGGLE_ATTR}][${TOGGLE_TOUCH_ATTR}] { width: 44px; height: 44px; top: 0; left: 0; }
`;
  const SVG_NS = "http://www.w3.org/2000/svg";
  // Android の init script にだけ付く設定。指で押せる大きさのボタンにする
  const isTouchLayout = config.mediaPopupRequiresMultiColumn === true;

  // blurred: ぼかし中（押すと解除）／ shown: 解除中（押すとかける）
  type ToggleState = "blurred" | "shown";

  const unblurredKeys = new Set<string>();
  const processed = new WeakSet<Element>();
  // このスクリプトがぼかしを付けた要素
  const selfBlurred = new WeakSet<Element>();
  let disarmClickSuppression: (() => void) | null = null;
  const claimedPresses = new WeakSet<Event>();

  // 入れ子のぼかし対象は同じ画像を共有するため、1回の押下は最も内側の要素だけが長押しとして扱う
  function claimPress(press: Event): boolean {
    if (claimedPresses.has(press)) return false;
    claimedPresses.add(press);
    return true;
  }

  const VIDEO_PLAYER_SELECTOR = "div[data-testid='videoPlayer']";
  // 走査の起点（長押し操作を付ける要素）。再生部品はここに含めない
  const ROOT_SELECTOR =
    "div[data-testid='tweetPhoto'], div[data-testid='card.wrapper'], div[data-testid='previewInterstitial']";

  // 新しい X の画面の動画プレイヤー: video を直下に持つ div（動画も GIF も同じ形）
  function isNewPlayer(el: Element): el is HTMLDivElement {
    return (
      el instanceof HTMLDivElement &&
      Array.from(el.children).some((child) => child.tagName === "VIDEO") &&
      // 旧 DOM の videoPlayer の内側（videoComponent など）は、外側の videoPlayer が対象
      !el.closest(VIDEO_PLAYER_SELECTOR)
    );
  }

  // 動画・写真を開いた再生画面（旧 DOM の印）
  const LEGACY_VIEWER_SELECTOR =
    "[data-testid='swipe-to-dismiss'], [data-testid='vss-scroll-view']";

  // 再生画面に大きく表示中のメディアか。ぼかさず、X の閉じるボタンと重なる切替ボタンも出さない。
  // 再生画面に並ぶ返信などの投稿の中のメディアは含めない
  function isViewerMedia(el: Element): boolean {
    if (el.closest(LEGACY_VIEWER_SELECTOR)) return true;
    if (!window.__mcxXDom?.isMediaViewerOpen()) return false;
    return (
      el.closest('[role="dialog"]') !== null &&
      el.closest('article, [role="article"]') === null
    );
  }

  function isVideoPlayer(el: Element): boolean {
    return (
      (el instanceof HTMLDivElement && el.matches(VIDEO_PLAYER_SELECTOR)) ||
      isNewPlayer(el)
    );
  }

  // 新しい X の画面の画像: 写真のリンク（/status/<id>/photo/<n>）の中の img と、リンクカードの画像。
  // 動画プレイヤーの重ね表示の画像（poster）は、外側のプレイヤーがぼかされるので対象にしない
  function isNewImageTarget(el: Element): el is HTMLImageElement {
    const hub = window.__mcxXDom;
    if (!hub || !(el instanceof HTMLImageElement)) return false;
    if (hub.videoPlayerOf(el)) return false;
    if (hub.isCardImage(el)) return true;
    const link = el.closest("a");
    return link !== null && hub.isPhotoLink(link);
  }

  // 新しい画面の走査の起点: 写真のリンクと、リンクカードの画像の親
  function getNewRoots(): HTMLElement[] {
    const hub = window.__mcxXDom;
    if (!hub) return [];
    const cardParents = hub
      .cardImagesIn(document.body)
      .flatMap((image) => (image.parentElement ? [image.parentElement] : []));
    return [...hub.photoLinksIn(document.body), ...cardParents];
  }

  // 再生前のサムネイル: 背景画像を持ち、兄弟に IMG がある div
  function isThumbnail(el: Element): boolean {
    if (!(el instanceof HTMLDivElement)) return false;
    if (!el.style.backgroundImage.includes("url(")) return false;
    const siblings = el.parentElement
      ? Array.from(el.parentElement.children)
      : [];
    return siblings.some((sibling) => sibling.tagName === "IMG");
  }

  // ぼかし対象は、再生前のサムネイルと、再生部品（videoPlayer）。
  // 再生部品の内側のサムネイル（overlay）は、外側の再生部品がぼかされるので対象にしない
  // （二重にぼけるのと、切替ボタンが再生部品の内側と親側に重複するのを避ける）
  function isBlurTarget(el: Element): el is HTMLElement {
    if (isVideoPlayer(el)) return !isViewerMedia(el);
    if (isThumbnail(el)) {
      return !el.closest(VIDEO_PLAYER_SELECTOR) && !isViewerMedia(el);
    }
    return isNewImageTarget(el) && !isViewerMedia(el);
  }

  function getBlurTargets(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll("div, img")).filter(isBlurTarget);
  }

  // host（ぼかし対象の親要素。メディアと同じ大きさ）の直下にある対象
  function getHostTargets(host: Element): HTMLElement[] {
    return Array.from(host.children).filter(isBlurTarget);
  }

  // media_preview_target.ts の mcxPreviewMediaKey の複製（inject は別エントリのため import できない）。
  // サムネイル URL の pathname から拡張子を除いたもの。サイズ指定の違いを吸収する。
  function mediaKey(url: string): string | null {
    try {
      return new URL(url).pathname.replace(/\.[A-Za-z0-9]+$/, "");
    } catch {
      return null;
    }
  }

  // 要素ごとの識別子。poster が無い・URL が解釈できない再生部品を、他と混ぜずに扱う
  const elementIds = new WeakMap<Element, string>();
  let nextElementId = 0;
  function elementKey(el: Element): string {
    let id = elementIds.get(el);
    if (id === undefined) {
      id = `element:${nextElementId++}`;
      elementIds.set(el, id);
    }
    return id;
  }

  function getThumbnailKey(target: HTMLElement): string {
    const background = target.style.backgroundImage;
    const url = background.match(/url\(["']?(.*?)["']?\)/)?.[1];
    return (url && mediaKey(url)) ?? background;
  }

  function getPlayerKey(player: HTMLElement): string {
    const poster = player
      .querySelector("video[poster]")
      ?.getAttribute("poster");
    return (poster && mediaKey(poster)) ?? elementKey(player);
  }

  // 解除状態のキー。サムネイルと再生部品の poster は同じ画像を指すため、同じキーになる
  // 新しい画面の画像は src の pathname（拡張子なし）をキーにする
  function getImageKey(image: HTMLImageElement): string {
    return mediaKey(image.src) ?? elementKey(image);
  }

  function getTargetKey(target: HTMLElement): string {
    if (isVideoPlayer(target)) return getPlayerKey(target);
    if (target instanceof HTMLImageElement) return getImageKey(target);
    return getThumbnailKey(target);
  }

  function isUnblurred(target: HTMLElement): boolean {
    return unblurredKeys.has(getTargetKey(target));
  }

  // 値が同じでも代入すると style の変化として再走査されるため、変化時のみ代入する
  function syncBlur(target: HTMLElement): void {
    const value = isUnblurred(target) ? "" : `blur(${BLUR_AMOUNT})`;
    if (target.style.filter !== value) target.style.filter = value;
    if (value) selfBlurred.add(target);
    else selfBlurred.delete(target);
  }

  // 再生画面と分かる前に付けたぼかしを戻す。X が付けた filter は消さない
  function releaseBlur(target: HTMLElement): void {
    if (selfBlurred.delete(target)) target.style.filter = "";
  }

  function createSvgElement(
    tag: string,
    attributes: Record<string, string>,
  ): SVGElement {
    const element = document.createElementNS(SVG_NS, tag);
    Object.entries(attributes).forEach(([name, value]) =>
      element.setAttribute(name, value),
    );
    return element;
  }

  // blurred は「目」、shown は「斜線入りの目」
  function createIcon(state: ToggleState): SVGElement {
    const svg = createSvgElement("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    svg.append(
      createSvgElement("path", {
        d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z",
      }),
      createSvgElement("circle", { cx: "12", cy: "12", r: "3" }),
    );
    if (state === "shown") {
      svg.append(createSvgElement("path", { d: "M4 4l16 16" }));
    }
    return svg;
  }

  // 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で設定する。ハブ未ロード時はキー文字列を設定する。
  function applyAttrText(el: Element, attr: string, key: string): void {
    if (window.__mcxI18n) window.__mcxI18n.apply(el, key, { attr });
    else el.setAttribute(attr, key);
  }

  // 中身の差し替えは childList の変化として再走査されるため、状態が変わったときだけ書き換える
  function renderToggle(button: Element, state: ToggleState): void {
    if (button.getAttribute(TOGGLE_STATE_ATTR) === state) return;
    button.setAttribute(TOGGLE_STATE_ATTR, state);
    const face = button.firstElementChild;
    if (!face) return;
    face.replaceChildren(createIcon(state));
    const key = state === "blurred" ? "blurToggle.show" : "blurToggle.hide";
    // 言語切替時の再適用は 1 要素につき 1 属性のため、名前とツールチップは別の要素に持たせる
    applyAttrText(button, "aria-label", key);
    applyAttrText(face, "title", key);
  }

  function createToggle(host: HTMLElement): HTMLElement {
    const position = getComputedStyle(host).position;
    if (position === "" || position === "static") {
      host.style.position = "relative";
    }
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute(TOGGLE_ATTR, "");
    if (isTouchLayout) button.setAttribute(TOGGLE_TOUCH_ATTR, "");
    button.appendChild(document.createElement("span"));
    host.appendChild(button);
    return button;
  }

  function findToggle(host: Element): Element | undefined {
    return Array.from(host.children).find((child) =>
      child.hasAttribute(TOGGLE_ATTR),
    );
  }

  function syncToggle(host: HTMLElement): void {
    const [first] = getHostTargets(host);
    if (!first) return;
    renderToggle(
      findToggle(host) ?? createToggle(host),
      isUnblurred(first) ? "shown" : "blurred",
    );
  }

  // 押した host（メディア1件）の対象だけを、先頭の対象の状態を反転した状態に揃える
  function toggleHost(host: Element): void {
    const targets = getHostTargets(host);
    if (targets.length === 0) return;
    const wasUnblurred = isUnblurred(targets[0]);
    targets.forEach((target) => {
      if (wasUnblurred) unblurredKeys.delete(getTargetKey(target));
      else unblurredKeys.add(getTargetKey(target));
    });
    setBlurImage();
  }

  function listenOnToggle(
    type: string,
    handle: (event: Event, button: Element) => void,
    options: AddEventListenerOptions = {},
  ): void {
    window.addEventListener(
      type,
      (event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest(TOGGLE_SELECTOR);
        if (button) handle(event, button);
      },
      { ...options, capture: true },
    );
  }

  // image_popup.ts などは document の capture で click を拾うため、ボタン側のリスナーでは
  // 止められない。window の capture で受けて、メディアや X 本体へ渡さない。
  function interceptToggleEvents(): void {
    listenOnToggle("click", (event, button) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (button.parentElement) toggleHost(button.parentElement);
    });
    // ボタンは写真やリンクの a の内側にあるため、中クリックで開かないようにする。切替はしない
    listenOnToggle("auxclick", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    });
    listenOnToggle("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    // 離す操作（mouseup / pointerup / touchend）は止めない。メディアで押してボタンの上で
    // 離したときに、メディア側の長押しタイマーを取り消せなくなる。
    const stop = (event: Event) => event.stopPropagation();
    listenOnToggle("pointerdown", stop);
    listenOnToggle("mousedown", (event) => {
      event.stopPropagation();
      // 中ボタンは押した時点の既定動作（オートスクロールやリンクを開く操作）も打ち消す
      if ((event as MouseEvent).button === 1) event.preventDefault();
    });
    listenOnToggle("touchstart", stop, { passive: true });
    listenOnToggle("dblclick", stop);
    // preventDefault はしない。ボタン標準の click を発生させる
    const stopActivationKey = (event: Event) => {
      const key = (event as KeyboardEvent).key;
      if (key === "Enter" || key === " ") event.stopPropagation();
    };
    listenOnToggle("keydown", stopActivationKey);
    listenOnToggle("keyup", stopActivationKey);
  }

  function addToggleStyle(): void {
    if (document.getElementById(TOGGLE_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = TOGGLE_STYLE_ID;
    style.textContent = TOGGLE_CSS;
    (document.head ?? document.documentElement).appendChild(style);
  }

  // 長押しを離すと click が発生する。image_popup.ts などは document の capture で
  // click を拾うため、それより先に実行される window の capture で打ち消す。
  function suppressNextClickOn(root: HTMLElement): void {
    disarmClickSuppression?.();
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;

    function suppressClick(e: Event): void {
      const target = e.target;
      if (!(target instanceof Node)) return;
      // 画像の外で離した場合、click は画像を含む祖先要素に発生する
      if (!root.contains(target) && !target.contains(root)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      disarm();
    }

    function disarmAfterRelease(): void {
      if (releaseTimer !== null) clearTimeout(releaseTimer);
      releaseTimer = setTimeout(disarm, CLICK_SUPPRESS_RELEASE_MS);
    }

    function disarmAfterMouseUp(e: MouseEvent): void {
      if (e.button === 0) disarmAfterRelease();
    }

    function disarm(): void {
      if (releaseTimer !== null) clearTimeout(releaseTimer);
      window.removeEventListener("click", suppressClick, true);
      window.removeEventListener("pointerdown", disarm, true);
      window.removeEventListener("mouseup", disarmAfterMouseUp, true);
      window.removeEventListener("touchend", disarmAfterRelease, true);
      window.removeEventListener("touchcancel", disarmAfterRelease, true);
      window.removeEventListener("pointercancel", disarmAfterRelease, true);
      disarmClickSuppression = null;
    }

    window.addEventListener("click", suppressClick, true);
    window.addEventListener("pointerdown", disarm, true);
    window.addEventListener("mouseup", disarmAfterMouseUp, true);
    window.addEventListener("touchend", disarmAfterRelease, true);
    window.addEventListener("touchcancel", disarmAfterRelease, true);
    window.addEventListener("pointercancel", disarmAfterRelease, true);
    disarmClickSuppression = disarm;
  }

  // 起点の外の再生部品は、自身がぼかし対象になる
  function hasBlurredTarget(root: HTMLElement): boolean {
    const targets = getBlurTargets(root);
    if (isBlurTarget(root)) targets.push(root);
    return targets.some((target) => !isUnblurred(target));
  }

  // 長押しではぼかしを切り替えない。ぼかしたまま離したときにメディアが開かないようにする
  function handleLongPress(root: HTMLElement): void {
    if (!hasBlurredTarget(root)) return;
    suppressNextClickOn(root);
  }

  // 長押しとみなすまでの時間（ms）。
  const LONG_PRESS_MS = 500;
  // タッチ開始位置からこの距離（px）を超えて動いたらスワイプとみなし、長押しを取り消す。
  const TOUCH_MOVE_CANCEL_PX = 10;

  // 長押し判定のタイマー。start は既存のタイマーを取り消さずに新しく張る（従来どおり）。
  function createLongPressTimer(root: HTMLElement): {
    start: () => void;
    cancel: () => void;
  } {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return {
      start: () => {
        timer = setTimeout(() => {
          handleLongPress(root);
          timer = null;
        }, LONG_PRESS_MS);
      },
      cancel: () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      },
    };
  }

  function suppressDragAndContextMenu(root: HTMLElement): void {
    root.querySelectorAll("img").forEach((img) => {
      img.draggable = false;
      img.addEventListener("dragstart", (e) => e.preventDefault());
    });
    root.addEventListener("dragstart", (e) => e.preventDefault());
    root.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  function attachMouseLongPress(root: HTMLElement): void {
    const timer = createLongPressTimer(root);
    root.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || !claimPress(e)) return;
      timer.start();
    });
    root.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      timer.cancel();
    });
    root.addEventListener("mouseleave", timer.cancel);
  }

  function attachTouchLongPress(root: HTMLElement): void {
    const timer = createLongPressTimer(root);
    let startX = 0;
    let startY = 0;
    root.addEventListener(
      "touchstart",
      (e) => {
        if (!claimPress(e)) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        timer.start();
      },
      { passive: true },
    );
    // touchend.preventDefault() は passive な touchstart の後では
    // Android WebView のジェスチャー追跡を壊す場合があるため使わない。
    root.addEventListener("touchend", timer.cancel);
    // touchcancel ではタイマーをキャンセルしない。Android の長押し検出自体が ~500ms で
    // touchcancel を発火するため、正規の長押し判定前にキャンセルされてしまう。
    // スワイプは touchmove の移動距離判定（TOUCH_MOVE_CANCEL_PX）で保護されている。
    root.addEventListener(
      "touchmove",
      (e) => {
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (Math.sqrt(dx * dx + dy * dy) > TOUCH_MOVE_CANCEL_PX) {
          timer.cancel();
        }
      },
      { passive: true },
    );
  }

  function attachInteraction(root: HTMLElement): void {
    suppressDragAndContextMenu(root);
    attachLongPress(root);
  }

  function attachLongPress(root: HTMLElement): void {
    attachMouseLongPress(root);
    attachTouchLongPress(root);
  }

  // 動画の再生ボタンを押して再生部品に作り替えられたときなど、ぼかし対象が無くなった host のボタンを取り除く
  function removeOrphanToggles(): void {
    document.body.querySelectorAll(TOGGLE_SELECTOR).forEach((button) => {
      const host = button.parentElement;
      if (host && getHostTargets(host).length === 0) button.remove();
    });
  }

  // 走査の起点（tweetPhoto など）の内側の対象を同期し、親要素（host）を集める。
  // 入れ子の起点は同じ host を指すため、host 単位にまとめる
  function syncRoots(hosts: Set<HTMLElement>): void {
    const roots = [
      ...Array.from(document.body.querySelectorAll<HTMLElement>(ROOT_SELECTOR)),
      ...getNewRoots(),
    ];
    roots.forEach((image) => {
      const targets = getBlurTargets(image as HTMLElement);
      if (targets.length === 0) return;
      if (!processed.has(image)) {
        processed.add(image);
        attachInteraction(image as HTMLElement);
      }
      targets.forEach((target) => {
        syncBlur(target);
        if (target.parentElement) hosts.add(target.parentElement);
      });
    });
  }

  // 起点の外にある再生部品も拾う。起点にはしない（attachInteraction が contextmenu / dragstart を
  // 打ち消し、context_menu.ts / video_long_press_menu.ts と干渉するため）。
  // 起点の内側の再生部品は、その起点の長押しが効くので何もしない
  function syncPlayers(hosts: Set<HTMLElement>): void {
    const newPlayers = Array.from(
      document.body.querySelectorAll("video"),
    ).flatMap((video) =>
      video.parentElement && isNewPlayer(video.parentElement)
        ? [video.parentElement]
        : [],
    );
    const players = [
      ...Array.from(document.body.querySelectorAll(VIDEO_PLAYER_SELECTOR)),
      ...newPlayers,
    ];
    players.forEach((player) => {
      const target = player as HTMLElement;
      if (isViewerMedia(target)) {
        releaseBlur(target);
        return;
      }
      syncBlur(target);
      if (target.parentElement) hosts.add(target.parentElement);
      if (processed.has(target) || target.closest(ROOT_SELECTOR)) return;
      processed.add(target);
      attachLongPress(target);
    });
  }

  function setBlurImage(): void {
    const hosts = new Set<HTMLElement>();
    syncRoots(hosts);
    syncPlayers(hosts);
    hosts.forEach(syncToggle);
    removeOrphanToggles();
  }

  function observeDOMChanges(): void {
    let rafScheduled = false;
    function scheduleSetBlurImage(): void {
      if (rafScheduled) return;
      rafScheduled = true;
      requestAnimationFrame(() => {
        rafScheduled = false;
        setBlurImage();
      });
    }

    // 要素の追加・削除（動画の再生開始ではサムネイルが再生部品に置き換わる）と、style・poster の変化で再走査する
    new MutationObserver(scheduleSetBlurImage).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "poster", "src"],
    });
  }

  function setup(): void {
    addToggleStyle();
    interceptToggleEvents();
    setBlurImage();
    observeDOMChanges();
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
