(function () {
  const STYLE_ID = "multi-column-x-skeleton-shimmer-stop";
  // X は読み込み中の仮表示の ::after に、光の帯が流れる無限アニメーションを付ける。画面外でも動き続け、
  // Linux の WebKitGTK（X11）では待機中も再描画が続いて CPU を使うため、帯の ::after ごと消す。
  // 灰色の枠は要素本体の背景なので残る。
  // content:none だけでは、描画が消えてもアニメーションが動き続けることがあるため、animation も止める。
  // 画像用のクラスは読み込み後も要素に残るので、X と同じ「読み込み中」の条件に絞る
  // （読み込み後に付く枠線などの ::after を消さない）。
  const BAND_SELECTORS = [
    '[class~="x-skeleton-shimmer"]::after',
    '[class~="motion-safe:x-skeleton-shimmer"]::after',
    '[class*="x-skeleton-shimmer"]:has(img[data-loading])::after',
    '[class*="x-image-shimmer"]:has(img[data-loading])::after',
  ];
  const SHIMMER_STOP_CSS = `${BAND_SELECTORS.join(",")}{content:none!important;animation:none!important;}`;

  function createStyleElement(): void {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = SHIMMER_STOP_CSS;
    document.head.appendChild(style);
  }

  // document-start では head が未生成のことがある（custom_css.ts と同じ待ち方）
  function whenHeadReady(callback: () => void): void {
    if (document.head) {
      callback();
      return;
    }
    const observer = new MutationObserver(() => {
      if (!document.head) return;
      observer.disconnect();
      callback();
    });
    observer.observe(document, { childList: true, subtree: true });
  }

  function restoreIfMissing(): void {
    if (!document.head) return;
    if (document.getElementById(STYLE_ID)) return;
    createStyleElement();
  }

  let restoreTimer: ReturnType<typeof setTimeout> | undefined;

  // X の SPA が head の style 要素を消すことがあるため、消えたら作り直す（custom_css.ts と同じ自己修復）
  function observeHeadChildren(): void {
    new MutationObserver(() => {
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(restoreIfMissing, 100);
    }).observe(document.head, { childList: true });
  }

  whenHeadReady(() => {
    restoreIfMissing();
    observeHeadChildren();
  });
})();
