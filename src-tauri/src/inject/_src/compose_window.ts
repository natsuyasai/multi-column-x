/// <reference path="./types.d.ts" />
//
// PC の投稿ウィンドウだけの操作。下部バー（popup_toolbar.ts が作る）に足す。
// 投稿欄のページ判定は compose_dom.ts のハブを使う。
(function () {
  if (window.__mcxComposeMode !== "window") return;

  const HOME_URL = "https://x.com/home";
  const BUTTON_STYLE = [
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

  window.__multiColumnX = window.__multiColumnX || ({} as MultiColumnXAPI);
  window.__multiColumnX.navigateComposeWindow = (url) => {
    location.href = url;
  };

  function createBackButton(): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.id = "tv-compose-back-button";
    button.style.cssText = BUTTON_STYLE;
    window.__mcxI18n?.apply(button, "composeWindow.backToComposer");
    button.addEventListener("click", () => {
      window.__multiColumnX.navigateComposeWindow?.(HOME_URL);
    });
    return button;
  }

  // X は読み込み直さずにページを移るため、DOM の変化のたびに確かめる
  function watchDom(callback: () => void): void {
    if (window.__mcxDomObserver) {
      window.__mcxDomObserver.subscribe(callback);
      return;
    }
    new MutationObserver(callback).observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  function addBackButton(): void {
    const toolbar = document.getElementById("tv-popup-toolbar");
    if (!toolbar) return;
    const button = createBackButton();
    toolbar.appendChild(button);
    const update = () => {
      const onComposer = window.__mcxComposeDom?.isComposerPage() === true;
      button.style.display = onComposer ? "none" : "";
    };
    update();
    watchDom(update);
  }

  if (document.body) {
    addBackButton();
  } else {
    document.addEventListener("DOMContentLoaded", addBackButton);
  }
})();
