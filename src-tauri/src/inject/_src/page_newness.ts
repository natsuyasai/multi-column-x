// src-tauri/src/inject/_src/page_newness.ts
//
// 新着判定の基準（見たことのある最新）をページごとに持つ純粋ロジック。
// X は SPA なので、1 つのカラムの中でホーム・検索・投稿の詳細などを行き来する。基準を共有すると、
// 別のページの投稿を新着と誤ったり、本当の新着を見落としたりする。
// auto_reload.ts からだけ import すること（複数エントリから import すると共有チャンクになり連結が壊れる）。

/** 移った先で一覧を作り直してから、報告を始めるまでの時間（ms）。続けて描かれる分を新着としない。 */
const SETTLE_MS = 2000;
/** 移った後、一覧の丸ごとの入れ替わりを「新着」ではなく「読み込み」とみなす時間（ms）。 */
const FRESH_MS = 30_000;
/** 最初に開いたページへ戻った後、見覚えのある投稿が現れるのを待つ時間（ms）。 */
const RESUME_WAIT_MS = 3000;

interface SectionTracker {
  absorb(section: Element): boolean;
}

interface PageState {
  /**
   * normal: 通常の判定。fresh: 初めて移ってきたページで、前のページの投稿が残っていることがある。
   * resumed: 最初に開いたページへ戻った直後で、同じく残っていることがある。
   */
  phase: "normal" | "fresh" | "resumed";
  tracker: SectionTracker;
  lastIds: ReadonlySet<string>;
  /** 移ってくる直前のページで最後に見えていた投稿。 */
  leftoverIds: ReadonlySet<string>;
  enteredAt: number;
  baselineAt: number;
}

export interface PageNewnessDeps {
  readIds: (section: Element) => string[];
  createTracker: () => SectionTracker;
  now: () => number;
}

export interface PageNewness extends SectionTracker {
  /** 表示中のページを伝える。同じページなら何もしない。 */
  enter(pageKey: string): void;
}

export function createPageNewness(deps: PageNewnessDeps): PageNewness {
  // このカラムが最初に開いたページ（ホームのカラムならホーム、検索のカラムなら検索）。
  let first: { key: string; page: PageState } | null = null;
  let current: { key: string; page: PageState } | null = null;

  function enter(key: string): void {
    if (current?.key === key) return;
    const now = deps.now();
    const leftoverIds = current?.page.lastIds ?? new Set<string>();
    if (first?.key === key && first.page.lastIds.size > 0) {
      // 離れていた間に増えた分も新着として報告するため、基準を引き継ぐ
      Object.assign(first.page, {
        phase: "resumed",
        leftoverIds,
        enteredAt: now,
      });
      current = first;
      return;
    }
    // ほかのページは開くたびに基準を作り直す（検索を開き直すたびに結果を新着としないため）
    const page: PageState = {
      // 最初に開いたページには、前のページの投稿が残らない
      phase: current ? "fresh" : "normal",
      tracker: deps.createTracker(),
      lastIds: new Set(),
      leftoverIds,
      enteredAt: now,
      baselineAt: now,
    };
    current = { key, page };
    if (!first || first.key === key) first = current;
  }

  function absorbFresh(page: PageState, section: Element, ids: string[]) {
    const now = deps.now();
    if (!ids.some((id) => page.lastIds.has(id))) {
      // 一覧が丸ごと変わった = 前のページの投稿が、このページの投稿に入れ替わった
      page.tracker = deps.createTracker();
      page.baselineAt = now;
    }
    const newer = page.tracker.absorb(section);
    return newer && now - page.baselineAt >= SETTLE_MS;
  }

  function absorb(section: Element): boolean {
    if (!current) return false;
    const { page } = current;
    const ids = deps.readIds(section);
    if (ids.length === 0) {
      // 読み込み中。次に現れる一覧で基準を作り直す
      if (page.phase === "fresh") page.lastIds = new Set();
      return false;
    }
    const elapsed = deps.now() - page.enteredAt;
    if (page.phase === "fresh" && elapsed >= FRESH_MS) page.phase = "normal";
    // 前のページの一覧がそのまま残っている。このページの投稿と一部が重なることもあるので先に除く
    if (
      page.phase !== "normal" &&
      ids.every((id) => page.leftoverIds.has(id))
    ) {
      return false;
    }

    if (page.phase === "resumed") {
      const isOwnList = ids.some((id) => page.lastIds.has(id));
      if (!isOwnList && elapsed < RESUME_WAIT_MS) return false;
      page.phase = "normal";
    }

    const newer =
      page.phase === "fresh"
        ? absorbFresh(page, section, ids)
        : page.tracker.absorb(section);
    page.lastIds = new Set(ids);
    return newer;
  }

  return { enter, absorb };
}

/** 基準を分ける単位。検索は語（q）とタブ（f）だけで区別し、ほかのクエリの変化では分けない。 */
export function newnessPageKey(loc: {
  pathname: string;
  search: string;
}): string {
  if (loc.pathname !== "/search") return loc.pathname;
  const params = new URLSearchParams(loc.search);
  return JSON.stringify([loc.pathname, params.get("q"), params.get("f")]);
}
