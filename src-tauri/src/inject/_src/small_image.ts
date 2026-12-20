(function () {
  const config = window.__multiColumnXConfig;
  if (!config?.smallImageEnabled) return;
  const IMAGE_WIDTH = config.smallImageWidth || "50%";

  function getImageRoot(element: Element): Element | null {
    if (element.parentElement === null) return null;
    if (element.parentElement.getAttribute("aria-labelledby")) {
      return element.parentElement;
    }
    return getImageRoot(element.parentElement);
  }

  // 新しい X の画面: 投稿の -attachments の直下の子のうち、写真のリンクを含むものが carousel の外枠。
  // 引用の入れ物（中の写真は縮めない）は対象にしない。リンクカードは写真のリンクを持たないので対象外になる
  function isPhotoBlock(child: Element): boolean {
    const hub = window.__mcxXDom;
    if (!hub) return false;
    return (
      hub.quoteContainerOf(child) !== child &&
      hub.photoLinksIn(child).length > 0
    );
  }

  function setPhotoBlockWidth(): void {
    document.body
      .querySelectorAll('[id$="-attachments"]')
      .forEach((attachments) => {
        Array.from(attachments.children)
          .filter(isPhotoBlock)
          .forEach((block) => {
            (block as HTMLElement).style.width = IMAGE_WIDTH;
          });
      });
  }

  function hasNoText(el: Element): boolean {
    return (el.textContent ?? "").trim() === "";
  }

  // 投稿詳細の対象投稿（role の無い article）は -attachments の ID を持たない。写真のリンクから上へたどり、
  // 文字を含まない最も外側の入れ物（写真だけの添付の入れ物。リンクカードや引用が同居すれば写真の外枠）を縮める
  function photoFrameOf(link: Element, article: Element): HTMLElement {
    let frame = link;
    for (
      let cur = link.parentElement;
      cur && cur !== article && hasNoText(cur);
      cur = cur.parentElement
    ) {
      frame = cur;
    }
    return frame as HTMLElement;
  }

  function setDetailPhotoWidth(): void {
    const hub = window.__mcxXDom;
    if (!hub) return;
    hub
      .screenedPostsIn(document)
      .filter(
        (post) =>
          !post.hasAttribute("role") &&
          post.querySelector('[id$="-attachments"]') === null,
      )
      .forEach((article) => {
        hub
          .photoLinksIn(article)
          .filter((link) => hub.quoteContainerOf(link) === null)
          .forEach((link) => {
            photoFrameOf(link, article).style.width = IMAGE_WIDTH;
          });
      });
  }

  function setSmallImage(): void {
    const images = document.body.querySelectorAll(
      "div[data-testid='tweetPhoto']",
    );
    images.forEach((image) => {
      const root = getImageRoot(image);
      if (root === null) return;
      (root as HTMLElement).style.width = IMAGE_WIDTH;
    });
    setPhotoBlockWidth();
    setDetailPhotoWidth();
  }

  function observeDOMChanges(): void {
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "childList" && mutation.addedNodes.length > 0) {
          setSmallImage();
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  function setup(): void {
    setSmallImage();
    observeDOMChanges();
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
