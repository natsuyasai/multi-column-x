(function () {
  const config = window.__multiColumnXConfig;
  if (!config?.blurImageEnabled) return;
  const BLUR_AMOUNT = config.blurImageAmount || "10px";

  // ボタンや指を離してから、長押しに伴う click を待つ時間
  const CLICK_SUPPRESS_RELEASE_MS = 400;

  const unblurredKeys = new Set<string>();
  const processed = new WeakSet<Element>();
  let disarmClickSuppression: (() => void) | null = null;
  const claimedPresses = new WeakSet<Event>();

  // 入れ子のぼかし対象は同じ画像を共有するため、1回の押下は最も内側の要素だけが長押しとして扱う
  function claimPress(press: Event): boolean {
    if (claimedPresses.has(press)) return false;
    claimedPresses.add(press);
    return true;
  }

  function getBlurTargets(root: HTMLElement): HTMLElement[] {
    const candidates = root.querySelectorAll<HTMLElement>("div");
    const targets: HTMLElement[] = [];
    for (const div of Array.from(candidates)) {
      if (!div.style.backgroundImage.includes("url(")) continue;
      const siblings = div.parentElement
        ? Array.from(div.parentElement.children)
        : [];
      if (siblings.some((el) => el !== div && el.tagName === "IMG")) {
        targets.push(div);
      }
    }
    return targets;
  }

  function getTargetKey(target: HTMLElement): string {
    return target.style.backgroundImage;
  }

  function applyBlur(target: HTMLElement): void {
    const value = `blur(${BLUR_AMOUNT})`;
    if (target.style.filter === value) return;
    target.style.filter = value;
  }

  function removeBlur(target: HTMLElement): void {
    if (target.style.filter !== "") {
      target.style.filter = "";
    }
    const key = getTargetKey(target);
    if (key) unblurredKeys.add(key);
  }

  function toggleBlur(root: HTMLElement): void {
    const targets = getBlurTargets(root);
    if (targets.length === 0) return;

    // 最初のターゲットの状態を代表として判定し、全ターゲットを同じ状態に揃える
    const firstTarget = targets[0];
    const firstKey = getTargetKey(firstTarget);
    const isUnblurred = firstKey && unblurredKeys.has(firstKey);

    targets.forEach((target) => {
      const key = getTargetKey(target);
      if (isUnblurred) {
        applyBlur(target);
        if (key) unblurredKeys.delete(key);
      } else {
        removeBlur(target);
      }
    });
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

  function handleLongPress(root: HTMLElement): void {
    toggleBlur(root);
    suppressNextClickOn(root);
  }

  function attachInteraction(root: HTMLElement): void {
    root.querySelectorAll("img").forEach((img) => {
      img.draggable = false;
      img.addEventListener("dragstart", (e) => e.preventDefault());
    });
    root.addEventListener("dragstart", (e) => e.preventDefault());
    root.addEventListener("contextmenu", (e) => e.preventDefault());

    let mouseLongPressTimer: ReturnType<typeof setTimeout> | null = null;
    root.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || !claimPress(e)) return;
      mouseLongPressTimer = setTimeout(() => {
        handleLongPress(root);
        mouseLongPressTimer = null;
      }, 500);
    });
    const cancelMouseLongPress = () => {
      if (mouseLongPressTimer !== null) {
        clearTimeout(mouseLongPressTimer);
        mouseLongPressTimer = null;
      }
    };
    root.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      cancelMouseLongPress();
    });
    root.addEventListener("mouseleave", cancelMouseLongPress);

    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;
    root.addEventListener(
      "touchstart",
      (e) => {
        if (!claimPress(e)) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        longPressTimer = setTimeout(() => {
          handleLongPress(root);
          longPressTimer = null;
        }, 500);
      },
      { passive: true },
    );
    const cancelLongPress = () => {
      if (longPressTimer !== null) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };
    // touchend.preventDefault() は passive な touchstart の後では
    // Android WebView のジェスチャー追跡を壊す場合があるため使わない。
    root.addEventListener("touchend", cancelLongPress);
    // touchcancel ではタイマーをキャンセルしない。Android の長押し検出自体が ~500ms で
    // touchcancel を発火するため、正規の長押し判定前にキャンセルされてしまう。
    // スワイプは touchmove の 10px 判定で保護されている。
    root.addEventListener(
      "touchmove",
      (e) => {
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (Math.sqrt(dx * dx + dy * dy) > 10) {
          cancelLongPress();
        }
      },
      { passive: true },
    );
  }

  function setBlurImage(): void {
    const images = document.body.querySelectorAll(
      "div[data-testid='tweetPhoto'], div[data-testid='card.wrapper'], div[data-testid='previewInterstitial']",
    );
    images.forEach((image) => {
      const targets = getBlurTargets(image as HTMLElement);
      if (targets.length === 0) return;
      if (!processed.has(image)) {
        processed.add(image);
        attachInteraction(image as HTMLElement);
      }
      targets.forEach((target) => {
        const key = getTargetKey(target);
        if (key && unblurredKeys.has(key)) return;
        applyBlur(target);
      });
    });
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

    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (
          (mutation.type === "childList" && mutation.addedNodes.length > 0) ||
          mutation.type === "attributes"
        ) {
          scheduleSetBlurImage();
          return;
        }
      }
    }).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
  }

  function setup(): void {
    setBlurImage();
    observeDOMChanges();
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
