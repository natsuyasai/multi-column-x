// src-tauri/src/inject/_src/column_activity.ts
// 画面外のカラムを閉じてよいかの判断に使う、ページの状態の問い合わせ（Linux のみ）。
// 起動スクリプトには入れず、Rust が尋ねるときだけ評価して window.__mcxColumnActivity() を呼ぶ。
(function () {
  const TEXT_INPUT_TYPES = new Set([
    "text",
    "search",
    "email",
    "url",
    "tel",
    "password",
    "number",
  ]);
  const EDITOR_SELECTOR = '[contenteditable]:not([contenteditable="false"])';
  const ATTACHMENTS_SELECTOR = '[data-testid="attachments"]';
  const SEARCH_BOX_TESTID = "SearchBox_Search_Input";

  /** 画面の外にあるかは問わない（カラム自体が画面外にあるため）。非表示の指定だけを見る。 */
  function isDisplayed(element: Element): boolean {
    if (getComputedStyle(element).visibility === "hidden") return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      if ((node as HTMLElement).hidden) return false;
      if (getComputedStyle(node).display === "none") return false;
    }
    return true;
  }

  function displayed<T extends Element>(selector: string): T[] {
    return Array.from(document.querySelectorAll<T>(selector)).filter(
      isDisplayed,
    );
  }

  /** 検索カラムを開いたときに検索欄へ最初から入っている検索語か。 */
  function isInitialSearchTerm(input: HTMLInputElement): boolean {
    const isSearchBox =
      input.type === "search" || input.dataset.testid === SEARCH_BOX_TESTID;
    if (!isSearchBox) return false;
    const query = new URLSearchParams(location.search).get("q");
    // X の検索欄は打ち直すと初期値も変わりうるため、URL に検索語があればそれとだけ比べる
    return input.value === (query ?? input.defaultValue);
  }

  function isTypedInput(input: HTMLInputElement): boolean {
    return (
      TEXT_INPUT_TYPES.has(input.type) &&
      !input.readOnly &&
      !input.disabled &&
      input.value.trim() !== "" &&
      !isInitialSearchTerm(input)
    );
  }

  function hasDraft(): boolean {
    return (
      displayed(EDITOR_SELECTOR).some((editor) => editor.textContent?.trim()) ||
      displayed<HTMLTextAreaElement>("textarea").some((textarea) =>
        textarea.value.trim(),
      ) ||
      displayed<HTMLInputElement>("input").some(isTypedInput) ||
      displayed(ATTACHMENTS_SELECTOR).length > 0
    );
  }

  /** 音が出ている再生があるか。音声の要素は画面に表示されないため、表示の有無は見ない。 */
  function isPlayingAudio(): boolean {
    return Array.from(
      document.querySelectorAll<HTMLMediaElement>("video, audio"),
    ).some(
      (media) =>
        !media.paused && !media.ended && !media.muted && media.volume > 0,
    );
  }

  /** 読み込み前のページは、入力も再生も無いように見えるため null（確かめられない）を返す。 */
  window.__mcxColumnActivity = () => {
    if (document.readyState !== "complete" || location.href === "about:blank") {
      return null;
    }
    return { hasDraft: hasDraft(), playingAudio: isPlayingAudio() };
  };
})();
