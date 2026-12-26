/// <reference path="./types.d.ts" />
//
// PC の投稿ウィンドウだけの操作。下部バー（popup_toolbar.ts が作る）に足す。
// 投稿欄のページ判定は compose_dom.ts のハブを使う。
// コマンド名定数の一覧は constants.ts、イベント名は src/constants/ipc.ts を参照
(function () {
  if (window.__mcxComposeMode !== "window") return;

  const HOME_URL = "https://x.com/home";
  const GET_COMPOSE_KEEP_OPEN = "get_compose_keep_open";
  const SET_COMPOSE_KEEP_OPEN = "set_compose_keep_open";
  const COMPOSE_KEEP_OPEN_CHANGED = "compose-keep-open-changed";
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

  // 値を受け取るまでは、閉じない側（オン）として扱う
  let keepOpen = true;
  // 保存元が持つと分かっている値。保存の要求に失敗したときの戻し先
  let savedKeepOpen = true;
  // 押すか通知を受けるたびに進める。後から届いた古い応答で表示を戻さないため
  let keepOpenRevision = 0;

  // async にして、IPC が無いときや同期の例外も失敗として扱えるようにする
  async function invokeCommand(
    command: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const invoke = window.__TAURI__?.core?.invoke ?? window.__TAURI__?.invoke;
    if (!invoke) throw new Error("Tauri IPC is unavailable");
    return invoke(command, args);
  }

  function logFailure(error: unknown): void {
    console.error("[compose_window]", error);
  }

  // オンとオフは色だけでなく記号でも見分けられるようにする
  function showKeepOpen(button: HTMLButtonElement, enabled: boolean): void {
    keepOpen = enabled;
    button.setAttribute("aria-pressed", String(enabled));
    button.firstElementChild!.textContent = enabled ? "☑ " : "☐ ";
  }

  function toggleKeepOpen(button: HTMLButtonElement): void {
    const enabled = !keepOpen;
    const revision = ++keepOpenRevision;
    showKeepOpen(button, enabled);
    invokeCommand(SET_COMPOSE_KEEP_OPEN, { enabled }).then(
      () => {
        savedKeepOpen = enabled;
      },
      (error: unknown) => {
        logFailure(error);
        if (revision === keepOpenRevision) {
          showKeepOpen(button, savedKeepOpen);
        }
      },
    );
  }

  function receiveKeepOpen(button: HTMLButtonElement, enabled: boolean): void {
    keepOpenRevision++;
    savedKeepOpen = enabled;
    showKeepOpen(button, enabled);
  }

  // 起動スクリプトの値は作成時のまま残るため、読み込みのたびに問い合わせる
  function loadKeepOpen(button: HTMLButtonElement): void {
    const revision = keepOpenRevision;
    invokeCommand(GET_COMPOSE_KEEP_OPEN).then((value) => {
      if (revision !== keepOpenRevision || typeof value !== "boolean") return;
      receiveKeepOpen(button, value);
    }, logFailure);
  }

  async function listenKeepOpen(button: HTMLButtonElement): Promise<void> {
    const label = window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label;
    await window.__TAURI__?.event?.listen<boolean>(
      COMPOSE_KEEP_OPEN_CHANGED,
      (event) => receiveKeepOpen(button, event.payload),
      label ? { target: label } : undefined,
    );
  }

  function createPinButton(): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.id = "tv-compose-pin-button";
    button.style.cssText = BUTTON_STYLE;
    const mark = document.createElement("span");
    mark.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    window.__mcxI18n?.apply(label, "composeWindow.keepOpen");
    button.append(mark, label);
    showKeepOpen(button, keepOpen);
    button.addEventListener("click", () => toggleKeepOpen(button));
    return button;
  }

  function addPinButton(toolbar: HTMLElement): void {
    const button = createPinButton();
    toolbar.appendChild(button);
    listenKeepOpen(button).catch(logFailure);
    loadKeepOpen(button);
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

  function addBackButton(toolbar: HTMLElement): void {
    const button = createBackButton();
    toolbar.appendChild(button);
    const update = () => {
      const onComposer = window.__mcxComposeDom?.isComposerPage() === true;
      button.style.display = onComposer ? "none" : "";
    };
    update();
    watchDom(update);
  }

  function addToolbarButtons(): void {
    const toolbar = document.getElementById("tv-popup-toolbar");
    if (!toolbar) return;
    addPinButton(toolbar);
    addBackButton(toolbar);
  }

  if (document.body) {
    addToolbarButtons();
  } else {
    document.addEventListener("DOMContentLoaded", addToolbarButtons);
  }
})();
