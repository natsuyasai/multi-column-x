// src-tauri/src/inject/_src/safe_area_reset.ts
// 刷新後の X は viewport-fit=cover と env(safe-area-inset-*) の変数（--safe-area-*）を
// body の余白・ヘッダの上余白・ページ高さに使う。Android の WebView は、カラムやポップアップが
// 画面端に無くてもステータスバー等の inset を報告するため、上端に空白が残る。
// 旧 X はこの変数を使っていなかった（事実上 0）ので、0 に上書きする。
(function () {
  const STYLE_ID = "multi-column-x-safe-area-reset-style";

  // ポップアップは X 以外のサイトも開く。同じ名前の変数を使うサイトの表示を変えない。
  if (!/^(?:.+\.)?(?:x|twitter)\.com$/.test(location.hostname)) return;

  function apply(): void {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `:root { --safe-area-top:0px !important; --safe-area-right:0px !important; --safe-area-bottom:0px !important; --safe-area-left:0px !important; }`;
    document.head.appendChild(style);
  }

  function setup(): void {
    apply();
    // X がページを作り直すと消えるので入れ直す
    window.__mcxDomObserver?.subscribe(apply);
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
