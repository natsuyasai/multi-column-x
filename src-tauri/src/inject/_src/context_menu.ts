// src-tauri/src/inject/_src/context_menu.ts
// コマンド名定数の一覧は constants.ts を参照
const OPEN_LINK_POPUP_WINDOW = "open_link_popup_window";

/** クリック位置にメニューを置き、はみ出す軸は反転する。反転しても収まらなければ表示域内へ寄せる。 */
export function computeContextMenuPosition(
  click: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const place = (at: number, size: number, limit: number): number => {
    if (at + size <= limit) return at;
    if (at - size >= 0) return at - size;
    return Math.max(0, limit - size);
  };
  return {
    left: place(click.x, menu.width, viewport.width),
    top: place(click.y, menu.height, viewport.height),
  };
}

(function () {
  /** ポップアップで開ける（http / https の）絶対 URL。開けないリンクは null。 */
  function resolvePopupUrl(href: string): string | null {
    try {
      const url = new URL(href, "https://x.com");
      return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  function tauriInvoke(cmd: string, args: Record<string, unknown>): void {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
    if (invoke) {
      invoke(cmd, args);
    }
  }

  let contextMenu: HTMLDivElement | null = null;

  function removeContextMenu(): void {
    if (contextMenu) {
      contextMenu.remove();
      contextMenu = null;
    }
  }

  // ページの移動（戻る操作・URL の変化・非表示）でメニューを閉じる。
  // 履歴フックはここで 1 回だけ包み、元の関数へ this・引数・戻り値をそのまま渡す。
  // inject スクリプトはビルドエントリ間で import を共有できないため、このファイル内に置く。
  function closeMenuOnNavigation(
    isOpen: () => boolean,
    close: () => void,
  ): void {
    const closeIfOpen = (): void => {
      if (isOpen()) close();
    };
    window.addEventListener("popstate", closeIfOpen);
    window.addEventListener("pagehide", closeIfOpen);
    document.addEventListener("visibilitychange", () => {
      // 通知の自動更新は、表示状態を偽装してこのイベントを送る（auto_reload.ts）
      if (window.__mcxFakingVisibility) return;
      if (document.visibilityState === "hidden") closeIfOpen();
    });
    for (const name of ["pushState", "replaceState"] as const) {
      const original = history[name];
      history[name] = function (
        this: History,
        ...args: Parameters<History["pushState"]>
      ) {
        const before = location.href;
        const result = original.apply(this, args);
        if (location.href !== before) closeIfOpen();
        return result;
      };
    }
  }

  closeMenuOnNavigation(() => contextMenu !== null, removeContextMenu);

  function createContextMenu(x: number, y: number, url: string): void {
    removeContextMenu();

    const menu = document.createElement("div");
    menu.id = "tv-context-menu";
    menu.style.cssText = [
      "position: fixed",
      `left: ${x}px`,
      `top: ${y}px`,
      "z-index: 2147483647",
      "background: #15202b",
      "border: 1px solid #38444d",
      "border-radius: 6px",
      "padding: 4px 0",
      "box-sizing: border-box",
      "width: max-content",
      "max-width: 100%",
      "min-width: min(200px, 100%)",
      "box-shadow: 0 4px 16px rgba(0,0,0,0.5)",
      "font-family: sans-serif",
      "font-size: 14px",
      "color: #e7e9ea",
    ].join(";");

    const item = document.createElement("div");
    if (window.__mcxI18n) {
      window.__mcxI18n.apply(item, "contextMenu.openInPopup");
    } else {
      item.textContent = "contextMenu.openInPopup";
    }
    item.style.cssText = ["padding: 8px 16px", "cursor: pointer"].join(";");
    item.addEventListener("mouseenter", () => {
      item.style.background = "#1d9bf0";
    });
    item.addEventListener("mouseleave", () => {
      item.style.background = "";
    });
    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeContextMenu();
      // webviewLabelCaller は渡さない。実際の送信元 WebView（呼び出し元）は
      // Rust 側が caller.label() で判定するため、JS が自己申告する必要も権限も無い。
      tauriInvoke(OPEN_LINK_POPUP_WINDOW, {
        accountId: null,
        url,
      });
    });

    menu.appendChild(item);
    document.documentElement.appendChild(menu);
    contextMenu = menu;

    const rect = menu.getBoundingClientRect();
    const { left, top } = computeContextMenuPosition(
      { x, y },
      { width: rect.width, height: rect.height },
      {
        // スクロールバーの下に隠れないよう clientWidth/Height を使う
        width: document.documentElement.clientWidth || window.innerWidth,
        height: document.documentElement.clientHeight || window.innerHeight,
      },
    );
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  document.addEventListener(
    "contextmenu",
    function (e: MouseEvent) {
      const target = e.target as Element | null;
      if (!target) return;
      const link = target.closest("a");
      if (!link) return;
      if (link.hasAttribute("data-tv-navlink")) return;

      const href = link.getAttribute("href") ?? "";
      if (!href || href.startsWith("#")) return;
      const url = resolvePopupUrl(href);
      if (!url) return;

      e.preventDefault();
      e.stopPropagation();
      createContextMenu(e.clientX, e.clientY, url);
    },
    true,
  );

  document.addEventListener(
    "click",
    function () {
      removeContextMenu();
    },
    true,
  );

  document.addEventListener(
    "contextmenu",
    function () {
      removeContextMenu();
    },
    false,
  );
})();
