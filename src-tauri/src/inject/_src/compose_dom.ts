// compose_dom.ts
/// <reference path="./types.d.ts" />
//
// X の投稿欄と付属の画面を新旧 DOM の両方で特定する共有ハブ（window.__mcxComposeDom）。
// 各エントリは独立した IIFE で ES import できないため、x_dom.ts と同じくハブで共有する。
// 旧 DOM は data-testid、新 DOM は構造で特定する（投稿ボタンの文言は言語依存なので使わない）。
(function () {
  if (window.__mcxComposeDom) return;

  const DIALOG_SELECTOR = '[role="dialog"]';
  const FIELD_SELECTOR = '[data-testid^="tweetTextarea_"], form textarea';
  const INLINE_SELECTOR =
    'main [data-testid="tweetTextarea_0"], main form textarea';
  // 旧 DOM は投稿欄の外枠も tweetTextarea_0_label などの id を持ち、案内文を含むため除く
  const LEGACY_EDITOR_ID = /^tweetTextarea_\d+$/;
  const LEGACY_SUBMIT_SELECTOR =
    '[data-testid="tweetButtonInline"], [data-testid="tweetButton"]';
  const LAYER_SELECTOR =
    '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';
  const NOT_LAYER_SELECTOR = [
    '[data-testid="toast"]',
    '[role="alert"]',
    "section[aria-live]",
    "#tv-popup-toolbar",
    '[data-testid="BottomBar"]',
    '[data-testid="DMDrawer"]',
    '[data-testid="GrokDrawer"]',
  ].join(", ");

  // 狭い幅ではインライン投稿欄が DOM に残ったまま非表示になるため、表示中かを見る
  function isShown(el: Element): boolean {
    return el.getClientRects().length > 0;
  }

  // 付属の画面がページとして開く場合のパス。狭い幅では連投・予約・GIF がダイアログではなくページになる
  const ATTACHED_PATHS = ["/compose", "/i/foundmedia"];

  function isAttachedPath(pathname: string): boolean {
    return ATTACHED_PATHS.some(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    );
  }

  function isComposerPath(pathname: string): boolean {
    return pathname === "/home" || isAttachedPath(pathname);
  }

  // 同じパスを持つ別のサイトは投稿欄のページではない
  function isComposerPage(): boolean {
    return location.hostname === "x.com" && isComposerPath(location.pathname);
  }

  function isAttachedPage(): boolean {
    return isComposerPage() && isAttachedPath(location.pathname);
  }

  function fieldsIn(root: ParentNode): HTMLElement[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>(FIELD_SELECTOR),
    ).filter(
      (el) =>
        el.tagName === "TEXTAREA" ||
        LEGACY_EDITOR_ID.test(el.dataset.testid ?? ""),
    );
  }

  function inlineTextarea(): HTMLElement | null {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>(INLINE_SELECTOR),
    ).find((el) => isShown(el) && !el.closest(DIALOG_SELECTOR));
    return found ?? null;
  }

  function dialogComposer(): HTMLElement | null {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>(DIALOG_SELECTOR),
    ).find((dialog) => isShown(dialog) && fieldsIn(dialog).length > 0);
    return found ?? null;
  }

  function submitButton(
    fields: HTMLElement[],
    dialog: HTMLElement | null,
  ): Element | null {
    const scope = dialog ?? fields[0].closest("main") ?? document.body;
    const legacy = Array.from(
      scope.querySelectorAll(LEGACY_SUBMIT_SELECTOR),
    ).filter(
      (button) =>
        isShown(button) && (dialog || !button.closest(DIALOG_SELECTOR)),
    );
    if (legacy.length > 0) return legacy[legacy.length - 1];
    // 新 DOM の連投は欄ごとに form が分かれ、送信ボタンは最後の form にだけある
    const form = fields.map((field) => field.closest("form")).pop();
    if (!form) return null;
    const buttons = Array.from(form.querySelectorAll("button")).filter(
      (button) =>
        isShown(button) &&
        button.textContent?.trim() &&
        !button.querySelector("svg"),
    );
    return buttons.pop() ?? null;
  }

  function hasText(field: HTMLElement): boolean {
    const text =
      field instanceof HTMLTextAreaElement ? field.value : field.textContent;
    return !!text;
  }

  function isDisabled(button: Element): boolean {
    return (
      button.hasAttribute("disabled") ||
      button.getAttribute("aria-disabled") === "true"
    );
  }

  // ページとして開いた連続投稿は欄が複数あるため、main の中の表示中の欄をすべて見る
  function fieldsInMain(): HTMLElement[] {
    return Array.from(document.querySelectorAll("main"))
      .flatMap(fieldsIn)
      .filter((el) => isShown(el) && !el.closest(DIALOG_SELECTOR));
  }

  // ダイアログを開くと裏の投稿欄は空になるため、ダイアログを優先する
  function currentFields(dialog: HTMLElement | null): HTMLElement[] {
    return dialog ? fieldsIn(dialog) : fieldsInMain();
  }

  function composerState(): McxComposerState {
    if (!isComposerPath(location.pathname)) return "unknown";
    const dialog = dialogComposer();
    const fields = currentFields(dialog);
    if (fields.length === 0) return "unknown";
    const button = submitButton(fields, dialog);
    if (!button) return "unknown";
    // 画像だけの投稿は本文が空のまま投稿ボタンが有効になる
    return fields.some(hasText) || !isDisabled(button) ? "filled" : "empty";
  }

  function hasOpenLayer(): boolean {
    if (isAttachedPage()) return true;
    return Array.from(document.querySelectorAll(LAYER_SELECTOR)).some(
      (layer) =>
        isShown(layer) &&
        (!layer.closest("main") ||
          layer.getAttribute("aria-modal") === "true" ||
          // 旧 DOM の @ の候補は main の中に出る
          layer.getAttribute("role") === "listbox") &&
        !layer.closest(NOT_LAYER_SELECTOR),
    );
  }

  window.__mcxComposeDom = {
    isComposerPath,
    isComposerPage,
    isAttachedPage,
    inlineTextarea,
    dialogComposer,
    composerState,
    hasOpenLayer,
  };
})();
