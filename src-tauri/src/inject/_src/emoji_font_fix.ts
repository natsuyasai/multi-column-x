(function () {
  const STYLE_ID = "multi-column-x-emoji-font-fix";
  // Linux の WebKitGTK は、X のフォント指定の中で ASCII（数字・#・半角スペース）の字形を持つ
  // 最初のフォントとして Noto Color Emoji を選び、字送りが広がってしまう（Chromium は選ばない）。
  // 同名の @font-face を ASCII より後ろの範囲だけに限定して、ASCII を絵文字フォントの対象外にする。
  // 絵文字（U+0080 以降）は従来どおり描画される。
  const EMOJI_FONT_FIX_CSS =
    '@font-face{font-family:"Noto Color Emoji";src:local("Noto Color Emoji");unicode-range:U+0080-10FFFF;}';

  function createStyleElement(): void {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = EMOJI_FONT_FIX_CSS;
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
