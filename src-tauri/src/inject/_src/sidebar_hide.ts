/// <reference path="./types.d.ts" />
(function () {
  const SIDEBAR_SELECTOR = 'div[data-testid="sidebarColumn"]';
  const PRIMARY_SELECTOR = 'div[data-testid="primaryColumn"]';

  function expandChildren(
    root: HTMLElement,
    state: { stopped: boolean },
  ): void {
    if (state.stopped) return;
    for (const child of Array.from(root.children)) {
      if (state.stopped) return;
      if (child.tagName === "SECTION") {
        state.stopped = true;
        return;
      }
      const el = child as HTMLElement;
      if (
        el.tagName === "DIV" &&
        getComputedStyle(el).maxWidth.endsWith("px")
      ) {
        el.style.maxWidth = "100%";
      }
      expandChildren(el, state);
    }
  }

  function expandParents(primary: HTMLElement): void {
    let current: HTMLElement | null = primary.parentElement;
    while (current) {
      if (current.tagName === "MAIN") break;
      if (current.tagName === "DIV") {
        if (getComputedStyle(current).width.endsWith("px")) {
          current.style.width = "100%";
        }
      }
      current = current.parentElement;
    }
  }

  // ---- 新 DOM（刷新後の X）----
  // main の中のレイアウト用の要素。ここの max-width（X は CSS 変数で px 指定する）を外す
  const LAYOUT_TAGS = new Set([
    "MAIN",
    "DIV",
    "SECTION",
    "HEADER",
    "FORM",
    "UL",
  ]);
  // 仮想リストのセル。この中（投稿の画像など）の max-width は変えない
  const CELL_SELECTOR = "ul > li";
  const FLUID_TRACK = "minmax(0px, 1fr)";

  function setIfDiffers(el: HTMLElement, prop: string, value: string): void {
    if (el.style.getPropertyValue(prop) !== value) {
      el.style.setProperty(prop, value);
    }
  }

  /** main から各投稿の li に入る手前まで、px の max-width を 100% にする。 */
  function expandMainTree(root: HTMLElement): void {
    for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
      if (!LAYOUT_TAGS.has(el.tagName)) continue;
      // li の中は対象外（li 自身も含めない）
      if (el.closest(CELL_SELECTOR)) continue;
      if (getComputedStyle(el).maxWidth.endsWith("px")) {
        setIfDiffers(el as HTMLElement, "max-width", "100%");
      }
    }
  }

  /**
   * 固定幅のトラックを持つ grid の列定義を、child の入る列だけが伸びる指定にする。
   * 右サイドバーや左カラムを隠すと、空になった固定幅の列が残って main が広がらないため。
   * 例: 「600px 352px」→「minmax(0px, 1fr)」、child が 2 列目なら「auto minmax(0px, 1fr)」。
   */
  function fluidTracks(grid: HTMLElement, child: HTMLElement): void {
    const style = getComputedStyle(grid);
    if (!(style.gridTemplateColumns ?? "").includes("px")) return;
    const start = Number.parseInt(getComputedStyle(child).gridColumnStart, 10);
    const column = Number.isNaN(start) || start < 1 ? 1 : start;
    const tracks = [...Array(column - 1).fill("auto"), FLUID_TRACK];
    setIfDiffers(grid, "grid-template-columns", tracks.join(" "));
  }

  /** main の祖先（body の手前まで）の px の幅を 100% にし、固定幅の grid を 1 列にする。 */
  function expandMainAncestors(main: HTMLElement): void {
    let child: HTMLElement = main;
    let current = main.parentElement;
    while (current && current !== document.body) {
      if (current.tagName === "DIV") {
        const style = getComputedStyle(current);
        if (style.width.endsWith("px")) setIfDiffers(current, "width", "100%");
        if (style.maxWidth.endsWith("px")) {
          setIfDiffers(current, "max-width", "100%");
        }
        if (style.display === "grid") fluidTracks(current, child);
      }
      child = current;
      current = current.parentElement;
    }
  }

  function applyLegacy(primary: HTMLElement): void {
    primary.style.maxWidth = "100%";
    expandChildren(primary, { stopped: false });

    expandParents(primary);
  }

  function apply(): void {
    // 新: main の兄弟の aside。旧: sidebarColumn（ハブが両方を探す。ハブ未ロードなら旧だけ）
    const sidebar =
      window.__mcxXDom?.rightSidebar() ??
      document.body.querySelector<HTMLElement>(SIDEBAR_SELECTOR);
    if (sidebar) {
      sidebar.style.setProperty("display", "none", "important");
    }

    const primary = document.body.querySelector<HTMLElement>(PRIMARY_SELECTOR);
    if (primary) {
      applyLegacy(primary);
      return;
    }
    const main = document.body.querySelector<HTMLElement>("main");
    if (!main) return;
    expandMainTree(main);
    expandMainAncestors(main);
  }

  const APPLY_DELAY_MS = 100;
  // DOM の変化が続いて後ろへ延び続けるときも、最初の変化からこの時間で必ず適用する
  const APPLY_MAX_WAIT_MS = 500;
  let applyTimer: ReturnType<typeof setTimeout> | undefined;
  let applyDeadline: number | null = null;

  function scheduleApply(): void {
    const now = Date.now();
    applyDeadline ??= now + APPLY_MAX_WAIT_MS;
    clearTimeout(applyTimer);
    applyTimer = setTimeout(
      () => {
        applyDeadline = null;
        apply();
      },
      Math.max(0, Math.min(APPLY_DELAY_MS, applyDeadline - now)),
    );
  }

  // 共有DOM監視ハブ(dom_observer.ts, window.__mcxDomObserver)経由でDOM変化を購読する。
  // ハブは document.body を childList+subtree で監視し、MutationRecordの詳細に依存
  // しないコールバック（毎回scheduleApply経由でapply()を再実行するだけ）を
  // requestAnimationFrameで1フレームにまとめて配る。ハブが無い環境（単体テストや、
  // 注入順序が変わった場合等）では、フォールバックとして従来と同じdocument.bodyの
  // childList+subtree監視をこのファイル単独で行う。
  function subscribeDomChanges(callback: () => void): () => void {
    if (window.__mcxDomObserver) {
      return window.__mcxDomObserver.subscribe(callback);
    }
    const observer = new MutationObserver(callback);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  function setup(): void {
    apply();
    subscribeDomChanges(scheduleApply);
  }

  if (document.body) {
    setup();
  } else {
    document.addEventListener("DOMContentLoaded", setup);
  }
})();
