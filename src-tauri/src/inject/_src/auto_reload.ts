// src-tauri/src/inject/_src/auto_reload.ts

import {
  createLocalStorageRecordStore,
  mergeNotificationIds,
  type NotificationRecordStore,
} from "./notification_record";
import { createPageNewness, newnessPageKey } from "./page_newness";
import {
  INITIAL_LOADING_STATE,
  POLL_INTERVAL_MS,
  evaluate,
  isLoadingRefreshClickTarget,
  isLoadingRefreshShortcut,
  isTimelineRequestUrl,
  requestFinished,
  requestStarted,
  startLoading,
  type LoadingState,
} from "./refresh_loading_logic";
import { buildTimelineResponseReport } from "./timeline_response_logic";

// --- 純粋関数（vitest で単体テストする） ---

/**
 * 投稿の status ID（数字文字列）を取り出す。X の要素の特定は共有ハブ（x_dom.ts）に任せる。
 * 新: div[role=article] の data-href、または -time の href。
 * 旧: time 子要素を持つ status リンクの href（time 子要素を持たない status リンク＝いいね等の
 * カウント表示リンクは対象外）。
 */
export function extractStatusId(article: Element): string | null {
  return (window.__mcxXDom as McxXDom).statusIdOf(article);
}

/**
 * 数値文字列 2 つの大小を比べる（BigInt は使わない）。a > b: 1, a < b: -1, 等しい: 0。
 * 桁数が長い方が大きく、同じ桁数なら文字列（辞書順）で比較する。
 */
export function compareStatusIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length > b.length ? 1 : -1;
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

/** 大きい方の status ID を返す。null は無いものとして扱い、両方 null なら null。 */
export function maxStatusId(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return compareStatusIds(a, b) >= 0 ? a : b;
}

/** section 配下の全投稿（[role=article]）の status ID の最大値。無ければ null。 */
export function collectMaxStatusId(section: Element): string | null {
  let max: string | null = null;
  for (const post of (window.__mcxXDom as McxXDom).postsIn(section)) {
    max = maxStatusId(max, extractStatusId(post));
  }
  return max;
}

/**
 * 投稿・通知の時刻（ms）。旧: article 内の全 time[datetime] を Date.parse した ms の最大値
 * （Date.parse が NaN になる要素は無視）。新: time 要素が無いので、メンション・返信の通知は
 * 投稿の status ID（snowflake）から時刻を算出する。読み取れなければ null。
 */
export function extractNotificationTimeMs(article: Element): number | null {
  let max: number | null = null;
  for (const time of Array.from(article.querySelectorAll("time[datetime]"))) {
    const ms = Date.parse(time.getAttribute("datetime") ?? "");
    if (Number.isNaN(ms)) continue;
    if (max === null || ms > max) max = ms;
  }
  if (max !== null) return max;
  const hub = window.__mcxXDom as McxXDom;
  const id = hub.statusIdOf(article);
  return id === null ? null : hub.snowflakeToTimeMs(id);
}

/** section 配下の全投稿の通知時刻（ms）の最大値。無ければ null。 */
export function collectMaxNotificationTimeMs(section: Element): number | null {
  let max: number | null = null;
  for (const post of (window.__mcxXDom as McxXDom).postsIn(section)) {
    const ms = extractNotificationTimeMs(post);
    if (ms !== null && (max === null || ms > max)) max = ms;
  }
  return max;
}

/**
 * 「見たことのある最新」の基準を保持し、新着かどうかを判定する。
 * 基準はページ読み込み（IIFE 再実行）でリセットされ、更新をまたいで引き継がれる。
 * 仮想リストの表示入れ替えで古いポストが出入りしても、基準より新しいものが
 * 現れない限り新着とは扱わない。
 * 基準が無い間の最初の取り込み（起動直後・ページ読み込み直後の取得分）は
 * 基準になるだけで新着とは扱わない。
 */
export interface NewnessTracker {
  /**
   * section の最大値を基準へ取り込む（基準 = max(基準, 現在の最大値)）。
   * 基準が既にある状態で、それより新しいものが section に現れたときだけ true を返す。
   * 基準がまだ無いときは値を基準に取り込むだけで false を返す。
   * section に読み取れる値が無ければ何もせず false（基準も作らない）。
   */
  absorb(section: Element): boolean;
}

export function createNewnessTracker<T>(
  readMax: (section: Element) => T | null,
  compare: (a: T, b: T) => number,
  initial: T | null = null,
): NewnessTracker {
  let session: T | null = initial;
  return {
    absorb(section: Element): boolean {
      const current = readMax(section);
      if (current === null) return false;
      if (session === null) {
        session = current;
        return false;
      }
      if (compare(current, session) <= 0) return false;
      session = current;
      return true;
    },
  };
}

// --- 通知の新着（時刻の無い通知。いいね・リポスト・フォロー等） ---

const NOTIFICATION_FIBER_ID_PREFIX = "notification-";
const NOTIFICATION_FIBER_MAX_DEPTH = 40;

/** 要素の React fiber から親へ辿り、context の値 notification-<id> を探す。 */
function readNotificationFiberId(el: Element): string | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  if (!key) return null;
  let fiber = (el as unknown as Record<string, unknown>)[key] as {
    memoizedProps?: { value?: unknown };
    return?: unknown;
  } | null;
  for (let depth = 0; fiber && depth < NOTIFICATION_FIBER_MAX_DEPTH; depth++) {
    const value = fiber.memoizedProps?.value;
    if (
      typeof value === "string" &&
      value.startsWith(NOTIFICATION_FIBER_ID_PREFIX)
    ) {
      return value;
    }
    fiber = fiber.return as typeof fiber;
  }
  return null;
}

/**
 * 通知のセル（li）の識別子。順に: (1) React fiber の notification-<id>
 * (2) メンション・返信（[role=article]）は status ID
 * (3) いいね等（div[role=link][data-href]）は data-href と通知の文言（aria-labelledby の要素。
 *     相対時刻など変わる文字列は含めない）の組。取れなければ null。
 */
export function notificationIdentifierOf(cell: Element): string | null {
  const hub = window.__mcxXDom as McxXDom;
  const candidates = [cell.firstElementChild, cell].filter(
    (el): el is Element => el !== null,
  );
  for (const el of candidates) {
    const fiberId = readNotificationFiberId(el);
    if (fiberId !== null) return fiberId;
  }
  const post = hub.postsIn(cell)[0];
  if (post) return hub.statusIdOf(post);
  const link = cell.querySelector<HTMLElement>("[role='link'][data-href]");
  const href = link?.getAttribute("data-href");
  if (!link || !href) return null;
  const labelId = link.getAttribute("aria-labelledby");
  const labelEl = labelId
    ? Array.from(cell.querySelectorAll("[id]")).find((el) => el.id === labelId)
    : undefined;
  const label = labelEl?.textContent ?? "";
  return `${href}|${label}`;
}

/** 先頭の li（data-index が最小。data-index が無いものは DOM 順の先頭）。 */
function firstNotificationCell(cells: HTMLElement[]): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const cell of cells) {
    const index = Number(cell.dataset.index ?? Number.NaN);
    const value = Number.isNaN(index) ? Number.POSITIVE_INFINITY : index;
    if (best === null || value < bestIndex) {
      best = cell;
      bestIndex = value;
    }
  }
  return best;
}

/**
 * 「見たことのある識別子の集合に無い識別子が、先頭の li に現れたら新着」とする判定。
 * 最初の取り込みは基準（集合）にするだけ。同じ識別子の描き直し・スクロールによる入れ替え・
 * 先頭の削除（2 件目が先頭になる）は新着にしない。識別子の取れる li が無ければ何もしない。
 */
export function createSeenIdentifierTracker(
  recordedFiberIds: string[] = [],
  onAbsorb: (ids: string[], headIsFiber: boolean) => void = () => {},
): NewnessTracker {
  const seen = new Set<string>(recordedFiberIds);
  // X はサーバー生成の一覧を先に出し、React が結び付くと識別子が fiber の ID へ変わるため、
  // 基準の有無は識別子の種類ごとに持つ（変わっただけの通知を新着にしない）。
  const primedKinds = new Set<boolean>();
  const isFiberId = (id: string): boolean =>
    id.startsWith(NOTIFICATION_FIBER_ID_PREFIX);
  if (recordedFiberIds.length > 0) primedKinds.add(true);
  return {
    absorb(section: Element): boolean {
      const cells = (window.__mcxXDom as McxXDom).cellsIn(section);
      const ids = new Map<HTMLElement, string>();
      for (const cell of cells) {
        const id = notificationIdentifierOf(cell);
        if (id !== null) ids.set(cell, id);
      }
      if (ids.size === 0) return false;
      const first = firstNotificationCell(cells);
      const firstId = first ? (ids.get(first) ?? null) : null;
      onAbsorb([...ids.values()], firstId !== null && isFiberId(firstId));
      const isNew =
        firstId !== null &&
        primedKinds.has(isFiberId(firstId)) &&
        !seen.has(firstId);
      ids.forEach((id) => seen.add(id));
      // 組み立ては先頭が最後のため、基準にするのは先頭の識別子の種類だけにする。
      if (firstId !== null) primedKinds.add(isFiberId(firstId));
      return isNew;
    },
  };
}

/**
 * 通知ページの新着。時刻（time[datetime]・メンションの snowflake）と識別子の集合のどちらかで検知する。
 * store を渡すと前回の記録を基準にするため、閉じている間に増えた分は起動時に新着になる。
 */
export function createNotificationNewnessTracker(
  store?: NotificationRecordStore,
): NewnessTracker {
  let headIsFiber = false;
  let visibleIds: string[] = [];
  let maxTimeMs: number | null = null;
  let recordedIds: string[] = [];
  let savedRecord = "";
  let fiberHeadSeen = false;
  // 組み立て前に時刻で知らせた起動時の新着を、組み立て後に識別子でもう一度知らせないための印。
  let reportedByTimeBeforeAssembly = false;

  function restore() {
    const record = store?.load() ?? null;
    maxTimeMs = record?.maxTimeMs ?? null;
    recordedIds = record?.ids ?? [];
    return {
      restored: record !== null,
      byTime: createNewnessTracker<number>(
        collectMaxNotificationTimeMs,
        (a, b) => {
          if (a === b) return 0;
          return a > b ? 1 : -1;
        },
        record?.maxTimeMs ?? null,
      ),
      byIdentifier: createSeenIdentifierTracker(record?.ids, (ids, isFiber) => {
        // fiber の ID 以外は読み込みの途中で変わるため記録しない。
        visibleIds = ids.filter((id) =>
          id.startsWith(NOTIFICATION_FIBER_ID_PREFIX),
        );
        headIsFiber = isFiber;
      }),
    };
  }

  let trackers: ReturnType<typeof restore> | null = null;
  return {
    absorb(section: Element): boolean {
      // IIFE の実行時は WebView のラベルがまだ無いことがあるため、記録は最初の取り込みで読む。
      trackers ??= restore();
      // どちらの基準も必ず更新する（短絡評価で片方の取り込みを飛ばさない）
      const foundByTime = trackers.byTime.absorb(section);
      let foundByIdentifier = trackers.byIdentifier.absorb(section);
      if (!fiberHeadSeen) {
        if (headIsFiber) {
          fiberHeadSeen = true;
          if (reportedByTimeBeforeAssembly) foundByIdentifier = false;
        } else if (trackers.restored && foundByTime) {
          reportedByTimeBeforeAssembly = true;
        }
      }
      const currentMax = collectMaxNotificationTimeMs(section);
      if (currentMax !== null) {
        maxTimeMs = Math.max(currentMax, maxTimeMs ?? currentMax);
      }
      recordedIds = mergeNotificationIds(visibleIds, recordedIds);
      // DOM が変わるたびに呼ばれるため、内容が変わったときだけ書き込む。
      const record = { ids: recordedIds, maxTimeMs };
      const serialized = JSON.stringify(record);
      if (serialized !== savedRecord) {
        savedRecord = serialized;
        store?.save(record);
      }
      return foundByTime || foundByIdentifier;
    },
  };
}

// --- 副作用（import 時に実行される IIFE） ---

(function () {
  // 更新後の監視（新着の出現・新着ピルの出現）の解除関数。互いに干渉しないよう別々に持ち、
  // それぞれ同時に 1 本だけにする。
  let stopNewTweetWatch: (() => void) | null = null;
  let stopNewPostsButtonWatch: (() => void) | null = null;
  // 更新後の監視を続ける最大時間（ms）。
  const AFTER_RELOAD_WATCH_MS = 30000;

  // 検索ページの更新（スクロール往復）: 下へスクロールする距離の決め方。
  // 必要な距離はビューポート高さの約 21〜24%（実測: 実カラム高さ 1424px で 300px は
  // 取得なし・350px は取得あり、Chrome 594px で 120px は取得なし・140px は取得あり）。
  // 固定値では背の高いカラムで届かないため、余裕を持たせてビューポート高さの 50% とし、
  // 低いビューポート向けの下限を 250px とする。
  const SCROLL_ROUNDTRIP_MIN_DISTANCE_PX = 250;
  const SCROLL_ROUNDTRIP_VIEWPORT_RATIO = 0.5;
  // 下へスクロールしてから先頭へ戻すまでの待ち時間（ms）。
  // 実測: 同一タスク内・rAF での即戻しは取得されないため setTimeout で待つ。
  const SCROLL_ROUNDTRIP_WAIT_MS = 60;

  // 検索の更新で、タイムラインの位置の読み出しを置き換えておく時間（ms）。
  // X の位置更新（アイドル時実行）が置き換え中に測定できるよう、実測で有効だった
  // 60〜200ms の中間を使う。
  const SEARCH_SHIFT_HOLD_MS = 100;

  // 先頭へ戻した後に scrollTop = 0 を再主張する時間（ms）。
  const SCROLL_TOP_PIN_MS = 1500;
  // 先頭固定を即座に解除するユーザー操作。
  const SCROLL_TOP_PIN_RELEASE_EVENTS = [
    "wheel",
    "touchstart",
    "keydown",
    "mousedown",
  ] as const;

  // ユーザー入力の直後とみなす時間（ms）。この間に起きたスクロールのずれはユーザーによるもの。
  // ホイール・キーのスクロールアニメーションは入力の直後に始まる。
  const USER_INPUT_GRACE_MS = 1000;
  // ページを開いた直後・戻る/進む操作の直後とみなす時間（ms）。X が表示位置を復元することがあるため、
  // この間に起きたずれはユーザーによるもの（復元された位置）として扱う。
  const NAVIGATION_GRACE_MS = 2000;

  // 最後に観測したスクロール位置。null は未観測（ページを開いた直後）。
  // 「先頭にいたのにずれた」かどうかの判定に使う。
  let lastObservedTop: number | null = null;
  // 最後のユーザー入力の時刻（Date.now()）。
  let lastUserInputAt = Number.NEGATIVE_INFINITY;
  // マウスボタン・タッチが押されたままか（スクロールバーのドラッグ・タッチスクロール中）。
  let pointerHeld = false;
  // タッチを始めた時刻、または最後に指が動いた時刻（Date.now()）。マウスで押しているときは null。
  let touchActiveAt: number | null = null;
  // 触れたままとみなす上限（ms）。触れている要素が描き直されると、指を離したことが window に届かない。
  // マウスは、ボタンを押していない mousemove で解除できるので上限を設けない。
  const TOUCH_HELD_MAX_MS = 10_000;
  // ページを開いた・戻る/進む操作をした時刻（Date.now()）。
  let lastNavigationAt = Date.now();
  // 戻る/進む操作の回数。
  let navigationCount = 0;

  function isPointerHeld(): boolean {
    return (
      pointerHeld &&
      (touchActiveAt === null || Date.now() - touchActiveAt < TOUCH_HELD_MAX_MS)
    );
  }

  /** ユーザーによるスクロールの可能性があるか（あれば補正しない。誤判定は常にこちらへ倒す）。 */
  function isLikelyUserScroll(): boolean {
    const now = Date.now();
    return (
      isPointerHeld() ||
      now - lastUserInputAt < USER_INPUT_GRACE_MS ||
      now - lastNavigationAt < NAVIGATION_GRACE_MS
    );
  }

  /** 自分で先頭へ戻す。 */
  function scrollToTopByScript(scrollingElement: Element): void {
    scrollingElement.scrollTop = 0;
    lastObservedTop = 0;
  }

  /**
   * 通知・検索ページで、先頭にいたのにユーザー操作によらずずれた（X の新着挿入等）なら先頭へ戻す。
   * それ以外は現在位置を観測値として記録する。往復の実行中は往復の位置を崩さない。
   */
  function correctExternalScrollOffset(): void {
    // 位置の読み出しはレイアウトを強制するので、補正しないページでは読まない（未観測に戻す）
    if (!isScrollRoundtripPage()) {
      lastObservedTop = null;
      topAnchors = [];
      return;
    }
    const el = document.scrollingElement;
    if (!el) return;
    const top = el.scrollTop;
    if (top <= 0) {
      lastObservedTop = top;
      rememberTopAnchor();
      return;
    }
    if (lastObservedTop === 0 && !scrollRoundtripRunning) {
      if (isShiftedByInsertion(top)) {
        // 触れている間に戻すと指の下の内容がずれるので、離した後（または次の更新）に判定し直す
        if (!isPointerHeld()) el.scrollTop = 0;
        return;
      }
      if (!isLikelyUserScroll()) {
        el.scrollTop = 0;
        return;
      }
    }
    lastObservedTop = top;
    topAnchors = [];
  }

  // 先頭を表示している間に覚えた、一覧の先頭の項目と画面上の位置。
  interface TopAnchor {
    key: string;
    y: number;
    replacedAt: number | null;
  }
  let topAnchors: TopAnchor[] = [];
  let topAnchorPage = "";
  // X の挿入とみなすずれの下限と、その間に先頭だった項目が動いてよい幅（px）。
  // 利用者のスクロールなら、項目はずれた分だけ動く。
  const INSERTION_MIN_SHIFT_PX = 40;
  const INSERTION_ANCHOR_TOLERANCE_PX = 8;
  // DOM の変化が位置の変化より先に見えると、先頭の項目が挿入された方へ替わる。前の項目も覚えておく時間（ms）。
  const REPLACED_ANCHOR_MS = 1000;

  /** 一覧の本当の先頭のセル。仮想リストで先頭が描かれていなければ null。 */
  function listTopCell(): HTMLElement | null {
    const section = xdom().timelineSection();
    if (!section) return null;
    const cells = xdom().cellsIn(section);
    return (
      cells.find(
        (cell) =>
          cell.dataset.index === "0" ||
          cell.style.transform === "translateY(0px)",
      ) ?? null
    );
  }

  function readTopAnchor(): TopAnchor | null {
    const cell = listTopCell();
    const rect = cell?.getBoundingClientRect();
    const key = cell && notificationIdentifierOf(cell);
    if (!rect || !key || rect.height === 0) return null;
    return { key, y: rect.top, replacedAt: null };
  }

  function rememberTopAnchor(): void {
    // 引き下げている間は一覧が下へ動いているので覚えない
    if (isPointerHeld() || pullRunning) return;
    const anchor = readTopAnchor();
    if (!anchor) return;
    const page = currentPageKey();
    if (page !== topAnchorPage) topAnchors = [];
    topAnchorPage = page;
    topAnchors = addTopAnchor(topAnchors, anchor);
  }

  /** 先頭の項目の記録を加える。入れ替わった前の項目も少しの間だけ残す。 */
  function addTopAnchor(anchors: TopAnchor[], anchor: TopAnchor): TopAnchor[] {
    const now = Date.now();
    const previous = anchors
      .filter(({ key }) => key !== anchor.key)
      .map((old) => ({ ...old, replacedAt: old.replacedAt ?? now }))
      .filter((old) => now - old.replacedAt < REPLACED_ANCHOR_MS);
    return [...previous, anchor];
  }

  /**
   * 見分けに使ってよい記録。入れ替わった前の項目は、その後に利用者の入力があれば使わない
   * （たまたま同じ場所へ来ることがある）。
   */
  function usableTopAnchors(anchors: TopAnchor[]): TopAnchor[] {
    const now = Date.now();
    return anchors.filter(
      ({ replacedAt }) =>
        replacedAt === null ||
        (now - replacedAt < REPLACED_ANCHOR_MS && lastUserInputAt < replacedAt),
    );
  }

  /**
   * 先頭からのずれが、X が上に挿入したことによるものか。X は見ている位置を保つので、先頭だった項目が
   * 画面上の同じ場所に残る。利用者のスクロールや、戻る操作での位置の復元では、その項目が動く。
   */
  function isShiftedByInsertion(top: number): boolean {
    if (currentPageKey() !== topAnchorPage) return false;
    return isAnyAnchorInPlace(top, usableTopAnchors(topAnchors));
  }

  /** top だけずれたのに、覚えた項目のどれかが画面上の同じ場所に残っているか。 */
  function isAnyAnchorInPlace(top: number, anchors: TopAnchor[]): boolean {
    if (top < INSERTION_MIN_SHIFT_PX || anchors.length === 0) return false;
    const section = xdom().timelineSection();
    if (!section) return false;
    return xdom()
      .cellsIn(section)
      .some((cell) => {
        const key = notificationIdentifierOf(cell);
        const anchor = anchors.find((candidate) => candidate.key === key);
        if (!anchor) return false;
        const rect = cell.getBoundingClientRect();
        return (
          rect.height > 0 &&
          Math.abs(rect.top - anchor.y) <= INSERTION_ANCHOR_TOLERANCE_PX
        );
      });
  }

  /**
   * 通知・検索ページのスクロール・DOM 変化ごとに呼ぶ。ずれを補正し、先頭を表示していれば
   * 基準より新しいものを新着として報告する（基準が無ければ基準になるだけ）。
   * 先頭以外を表示している間に見えたものは、報告せず基準へ取り込まない。
   */
  function handleScrollRoundtripPageChange(): void {
    pageNewness.enter(currentPageKey());
    if (scrollRoundtripRunning) return;
    correctExternalScrollOffset();
    if (!isScrollRoundtripPage()) return;
    // 先頭以外を表示している間は基準へ取り込まない。取り込むと、ユーザーが下を読んでいる間に
    // 先頭へ入った新着が黙って基準に吸収され、先頭へ戻っても報告されなくなる。
    // 先頭へ戻ったときの scroll イベントで取り込まれ、その場で報告される。
    if (isScrolling()) return;
    const section = xdom().timelineSection();
    if (!section) return;
    if (getNewnessTracker().absorb(section)) reportNewPostsCount(1);
  }

  // スクロール往復の実行中フラグ。二重実行を防ぐ。
  let scrollRoundtripRunning = false;
  // プルして更新の再現の実行中（始めるのを待っている間を含む）フラグ。
  let pullRunning = false;
  // 実行中の先頭固定の解除関数。二重固定を防ぐ。
  let releaseScrollTopPin: (() => void) | null = null;
  // 実行中の位置の読み出しの置き換えを中断して元へ戻す関数（再注入・dispose 用）。無ければ null。
  let cancelSearchShift: (() => void) | null = null;

  function isScrolling(): boolean {
    return document.scrollingElement
      ? document.scrollingElement.scrollTop > 0
      : false;
  }

  function xdom(): McxXDom {
    return window.__mcxXDom as McxXDom;
  }

  function isFollowingTabActive(): boolean {
    const tab = xdom().selectedTab();
    return tab !== null && xdom().isFollowingTab(tab);
  }

  function findNewPostsButton(): HTMLButtonElement | null {
    const section = xdom().timelineSection();
    return section ? xdom().findNewPostsButton(section) : null;
  }

  function reportNewPostsCount(count: number): void {
    const invoke =
      window.__TAURI_INTERNALS__?.invoke ??
      window.__TAURI__?.core?.invoke ??
      window.__TAURI__?.invoke;
    if (!invoke) return;
    // label は渡さない。実際の送信元 WebView（呼び出し元）は Rust 側が
    // caller.label() で判定するため、JS が自己申告する必要も権限も無い。
    invoke("report_new_posts_count", { count }).catch(() => {});
  }

  // 通常ページ: status ID の最大値（Snowflake ID は時系列で単調増加）。基準はページごとに分ける
  const pageNewness = createPageNewness({
    readIds: (section) =>
      xdom()
        .postsIn(section)
        .map(extractStatusId)
        .filter((id) => id !== null),
    createTracker: () =>
      createNewnessTracker<string>(collectMaxStatusId, compareStatusIds),
    now: () => Date.now(),
  });
  let lastPageKey = "";

  // 元のページの上に重なって開く画面（写真・動画のビューア、投稿画面）。裏の一覧は残る。
  function isOverlayPath(pathname: string): boolean {
    return (
      xdom().isMediaViewerPathname(pathname) ||
      /\/mediaviewer\/?$/i.test(pathname) ||
      pathname.startsWith("/compose/")
    );
  }

  /** 新着の基準を分けるページ。上に重なる画面では、開く前のページのままとみなす。 */
  function currentPageKey(): string {
    if (lastPageKey === "" || !isOverlayPath(location.pathname))
      lastPageKey = newnessPageKey(location);
    return lastPageKey;
  }

  // 通知ページ: 通知の時刻（いいね通知等は status リンクを持たないため ID は使えない）と、
  // 時刻の無い通知のための識別子の集合。前回の記録は起動をまたいで引き継ぐ。
  const notificationTracker = createNotificationNewnessTracker(
    createLocalStorageRecordStore(),
  );

  function isNotificationsPage(): boolean {
    return /^\/notifications(\/mentions)?\/?$/.test(location.pathname);
  }

  function getNewnessTracker(): NewnessTracker {
    pageNewness.enter(currentPageKey());
    return isNotificationsPage() ? notificationTracker : pageNewness;
  }

  /**
   * 現在表示中のポストを「見たことがある」ものとして基準へ取り込む。
   * 基準より新しいものが表示されていた（= 前回の監視窓の外で入った新着）ときだけ true。
   */
  function primeNewnessBaseline(): boolean {
    const section = xdom().timelineSection();
    if (!section) return false;
    return getNewnessTracker().absorb(section);
  }

  /** section の変化を一定時間だけ監視し、解除関数を返す。 */
  function watchSection(
    section: HTMLElement,
    onChange: (stop: () => void) => void,
  ): () => void {
    const stop = (): void => {
      observer.disconnect();
      clearTimeout(timeoutId);
    };
    const observer = new MutationObserver(() => onChange(stop));
    const timeoutId = setTimeout(stop, AFTER_RELOAD_WATCH_MS);
    observer.observe(section, { childList: true, subtree: true });
    return stop;
  }

  /**
   * 見たことのある最新より新しいポスト（通知ページでは通知）の出現を最大 30 秒監視し、
   * 出現したら新着として 1 回だけ報告する。
   */
  function waitForNewTweet(): void {
    const section = xdom().timelineSection();
    if (!section) return;
    stopNewTweetWatch?.();

    const tracker = getNewnessTracker();
    tracker.absorb(section);

    const pageKey = currentPageKey();
    stopNewTweetWatch = watchSection(section, (stop) => {
      if (currentPageKey() !== pageKey) {
        stop();
        return;
      }
      // 新しく見えたものは、報告するかどうかに関わらず「見たことがある」ものとして取り込む。
      const foundNewer = tracker.absorb(section);

      // 監視期間中（最大30秒）にユーザーがスクロールしていたら、DOM recycle による
      // 誤検出を避けるためその回の判定を打ち切る（新着報告しない）。
      // ただしユーザー操作によらないずれ（遅れて挿入された新着等）は先に先頭へ補正する。
      correctExternalScrollOffset();
      if (isScrolling()) {
        stop();
        return;
      }

      if (foundNewer) {
        stop();
        reportNewPostsCount(1);
      }
    });
  }

  // タイムラインの取得に最後に失敗したときのパス。成功したら null に戻す。
  let failedTimelinePath: string | null = null;
  // 取得を始めたときのパス。終わる前に別のページへ移ることがある。
  const timelineRequestPaths = new Map<number, string>();

  function onTimelineRequestFinished(
    id: number,
    status: number | undefined,
  ): void {
    const path = timelineRequestPaths.get(id) ?? location.pathname;
    timelineRequestPaths.delete(id);
    if (status === undefined) return;
    const failed = status === 0 || status >= 400;
    failedTimelinePath = failed ? path : null;
    // 新着の監視は続ける（X 自身の再取得で入った新着を報告するため）
    if (status >= 400) stopNewPostsButtonWatch?.();
  }

  /**
   * 見つけたボタンを新着ピルとして押してよいか。
   * ショートカット「.」を示すボタンは確実にピル。それ以外は「投稿の外のボタン」という広い判定で
   * 見つけたものなので、ピルが出るページ（ホームとリスト）に限り、取得に失敗した後は押さない
   * （「返信をさらに表示」や再試行のボタンを押さないため。429 の後の再試行は制限を長引かせる）。
   */
  function isClickablePill(button: HTMLButtonElement): boolean {
    if (button.getAttribute("aria-keyshortcuts") === ".") return true;
    return (
      /^\/(?:home|i\/lists\/\d+)\/?$/.test(location.pathname) &&
      failedTimelinePath !== location.pathname
    );
  }

  /** 新着ピルを押す。無ければ最大 30 秒、現れるのを待って 1 回だけ押す。 */
  function waitAndClickNewPostsButton(): void {
    stopNewPostsButtonWatch?.();
    const btn = findNewPostsButton();
    if (btn) {
      if (isClickablePill(btn)) clickByScript(btn);
      return;
    }
    const section = xdom().timelineSection();
    if (!section) return;
    const pageKey = currentPageKey();
    const startedAt = Date.now();
    const navigationsAtStart = navigationCount;
    // 先頭の投稿は、更新で一覧が入れ替わることがあるので、先頭を表示している間は覚え直す。
    // 利用者が離れたら捨てる（後で同じ場所へ来ても X の挿入と取り違えないため）。
    let anchors: TopAnchor[] = [];
    // 押すと先頭へ移動するため、利用者が先頭から離れている間は押さず、先頭へ戻るのを待つ。
    // 先頭だった投稿が画面上の同じ場所に残っていれば、X が上に挿入してずれただけなので押して先頭へ戻す
    // （ずれたままだと以後の自動更新が止まる）。確かめられないときは、始めてから（直前を含む）利用者の
    // 操作や戻る操作があれば利用者によるものとみなす（ボタンや戻る操作でも、スクリプトが位置を動かす）。
    const isAwayByUser = (): boolean => {
      const top = document.scrollingElement?.scrollTop ?? 0;
      if (top <= 0) {
        const current = readTopAnchor();
        if (current && !isPointerHeld())
          anchors = addTopAnchor(anchors, current);
        return false;
      }
      if (isAnyAnchorInPlace(top, usableTopAnchors(anchors))) return false;
      const isAway =
        lastUserInputAt >= startedAt - USER_INPUT_GRACE_MS ||
        navigationCount !== navigationsAtStart;
      if (isAway) anchors = [];
      return isAway;
    };
    isAwayByUser();
    let clickTimerId: ReturnType<typeof setTimeout> | null = null;
    const check = (): void => {
      if (clickTimerId !== null) return;
      if (isAwayByUser() || !findNewPostsButton()) return;
      // 旧 X では、取得の失敗が分かる（loadend）より先に再試行のボタンが描かれることがある。
      // 次のタスクまで待ってから判断する。
      clickTimerId = setTimeout(() => {
        clickTimerId = null;
        const found = findNewPostsButton();
        if (currentPageKey() === pageKey && (!found || isAwayByUser())) return;
        stopWatching();
        if (found && currentPageKey() === pageKey && isClickablePill(found)) {
          clickByScript(found);
        }
      }, 0);
    };
    const stopSectionWatch = watchSection(section, check);
    const expiryId = setTimeout(stopWatching, AFTER_RELOAD_WATCH_MS);
    window.addEventListener("scroll", check, { passive: true });

    function stopWatching(): void {
      stopSectionWatch();
      clearTimeout(expiryId);
      window.removeEventListener("scroll", check);
      if (clickTimerId !== null) clearTimeout(clickTimerId);
    }
    stopNewPostsButtonWatch = stopWatching;
  }

  // 自前で送る入力（「.」キー・プルのタッチ・クリック）の送出中は印を立て、利用者の操作・更新ローディングバーの
  // 合図に数えない（送出は同期なので、その間だけ真にする）。return_to_last_read.ts も読む。
  function asOwnInput(send: () => void): void {
    window.__mcxOwnInput = true;
    try {
      send();
    } finally {
      window.__mcxOwnInput = false;
    }
  }

  function dispatchOwnEvent(target: EventTarget, event: Event): void {
    asOwnInput(() => target.dispatchEvent(event));
  }

  function clickByScript(el: HTMLElement): void {
    asOwnInput(() => el.click());
  }

  // 入力が止まったとみなすまでの時間（ms）。
  const TYPING_IDLE_MS = 10_000;
  let lastTypedAt = Number.NEGATIVE_INFINITY;
  // 文字の変換中の入力欄。
  let composingTarget: EventTarget | null = null;

  /**
   * 利用者が入力中か（入力中は更新の合図を送らない）。
   * 入力欄にフォーカスが残っているだけでは入力中としない（自動更新が止まり続けるため）。
   * 書きかけの投稿とダイアログの中の入力欄は、手が止まっていても裏の一覧を動かさない。
   */
  function isTyping(): boolean {
    const field = document.activeElement;
    if (!field || !xdom().isEditableTarget(field) || !document.hasFocus()) {
      return false;
    }
    if (field === composingTarget) return true;
    if (Date.now() - lastTypedAt < TYPING_IDLE_MS) return true;
    if (field.closest('[role="dialog"]')) return true;
    // 検索ボックス（input）は、語が残っているのが普通なので数えない
    if (field instanceof HTMLInputElement) return false;
    const text =
      field instanceof HTMLTextAreaElement ? field.value : field.textContent;
    return (text ?? "").trim() !== "";
  }

  /**
   * X の「新しいポストを読み込む」ショートカット（「.」）を送る。
   * デスクトップの新しい X のタイムライン（フォロー中・リスト・検索）は focus・visibilitychange・
   * スクロール往復では取得を起こさず、このキーだけが取得（HomeLatestTimelineQuery /
   * ListTimeline / SearchByRawQuery）を起こす（実測、Windows）。入力中のときは何も送らず、偽を返す。
   */
  function dispatchRefreshShortcut(): boolean {
    if (isTyping()) return false;
    const focused = document.activeElement;
    withoutActiveElement(() => {
      for (const type of ["keydown", "keyup"]) {
        dispatchOwnEvent(
          document,
          new KeyboardEvent(type, { key: ".", code: "Period", bubbles: true }),
        );
      }
    });
    if (focused instanceof HTMLElement && xdom().isEditableTarget(focused)) {
      keepFocusAfterRefresh(focused);
    }
    return true;
  }

  /**
   * send の間だけ、フォーカスのある要素が無いように見せる。X は入力欄にフォーカスがあると
   * 「.」キーを無視する（実測、Windows）。実際に外すと、選択範囲や候補の表示が崩れる。
   */
  function withoutActiveElement(send: () => void): void {
    const own = Object.getOwnPropertyDescriptor(document, "activeElement");
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => document.body,
    });
    try {
      send();
    } finally {
      if (own) Object.defineProperty(document, "activeElement", own);
      else Reflect.deleteProperty(document, "activeElement");
    }
  }

  // 更新の後、X が入力欄からフォーカスを外すまでの時間の上限（ms）。実測は 0.5〜0.8 秒。
  const REFRESH_BLUR_WINDOW_MS = 3000;

  /**
   * 取得の後に X が外したフォーカスを入力欄へ戻す。戻さないと、続きの入力が X のショートカット
   * （いいねなど）として働く。利用者が自分で外したときは戻さない。
   */
  function keepFocusAfterRefresh(field: HTMLElement): void {
    const sentAt = Date.now();
    const onBlur = (): void => {
      const elapsed = Date.now() - sentAt;
      if (elapsed >= REFRESH_BLUR_WINDOW_MS || lastUserInputAt >= sentAt)
        return;
      setTimeout(() => {
        if (field.isConnected) field.focus({ preventScroll: true });
      }, 0);
    };
    field.addEventListener("blur", onBlur, { once: true });
    setTimeout(
      () => field.removeEventListener("blur", onBlur),
      REFRESH_BLUR_WINDOW_MS,
    );
  }

  // プルして更新の指の動き（上から下へ引き下ろす）。
  const PULL_START_ABOVE_TARGET_PX = 150;
  const PULL_DISTANCE_PX = 450;
  const PULL_STEP_PX = 15;
  const PULL_STEP_MS = 16;
  // 先頭へ戻した直後は X がまだスクロール位置を更新しておらず、プルが無視される
  // （実測: 待ち 0ms は 1/3、100ms 以上は 3/3）。余裕を見て待ってから始める。
  const PULL_START_DELAY_MS = 250;
  // 指の位置（どの要素の上で引くか）の上限。低いカラムでは高さの半分にする（下部のナビに当てない）。
  const PULL_TARGET_MAX_Y_PX = 400;
  // 始めるのを待ってから、これより遅れたプルは捨てる（ms）。
  const PULL_RESERVATION_MAX_MS = 2000;

  /** Android（mobile）の init script にだけ付く目印。 */
  function isAndroidApp(): boolean {
    return window.__multiColumnXConfig?.mediaPopupRequiresMultiColumn === true;
  }

  /**
   * 先頭でのプルして更新（引き下ろし）を、タッチイベントで再現する。
   * Android（タッチ端末向けの新しい X）は「.」キー・focus・visibilitychange・スクロール往復では
   * 取得を起こさず、プルだけが取得を起こす（実測、Android エミュレータ）。
   * 指の位置にある要素へ送る（body などへ送っても X は反応しない）。
   * 実行中は何もしない。始められないとき（入力中・非表示・一覧の上でないなど）と、途中で取り消したときは
   * onFailed を 1 回呼ぶ。ページが変わったときは呼ばない。
   */
  function dispatchPullToRefresh(onFailed: () => void = () => {}): void {
    if (pullRunning) return;
    if (
      document.hidden ||
      typeof Touch !== "function" ||
      typeof TouchEvent !== "function"
    ) {
      onFailed();
      return;
    }
    pullRunning = true;
    const reservedAt = Date.now();
    const path = location.pathname;
    setTimeout(() => {
      // 裏へ回って止まっていたカラムが動き出したときに、突然引き下げない
      const isStale = Date.now() - reservedAt > PULL_RESERVATION_MAX_MS;
      if (isStale || location.pathname !== path) pullRunning = false;
      else runPullGesture(path, onFailed);
    }, PULL_START_DELAY_MS);
  }

  /**
   * プルの指の位置の高さ。一覧が短いとその下は余白になり、余白へ送っても X は反応しない（実測、Android）ので、
   * 一覧の中ほどにする。
   */
  function pullTargetY(): number {
    const y = Math.min(
      PULL_TARGET_MAX_Y_PX,
      Math.round(window.innerHeight / 2),
    );
    const rect = xdom().timelineSection()?.getBoundingClientRect();
    if (!rect || rect.height === 0 || y < rect.bottom) return y;
    return Math.max(1, Math.round((rect.top + rect.bottom) / 2));
  }

  /** プルの指の位置にある要素。 */
  function pullTargetAt(x: number, y: number): Element {
    const found =
      typeof document.elementFromPoint === "function"
        ? document.elementFromPoint(x, y)
        : null;
    return found ?? document.body;
  }

  /** プルを始めてよく、続けてもよい状態か。先頭を表示していて、利用者が操作していないこと。 */
  function isIdleAtTop(): boolean {
    return (
      !document.hidden &&
      !isScrolling() &&
      !isPointerHeld() &&
      window.__mcxMediaPreviewHold !== true
    );
  }

  /**
   * プルを始めてよいか。指の位置がタイムラインの上にあることも確かめる。
   * ビューアやダイアログが開いていれば、指の位置はその要素になるので外れる。一覧が短いと指の位置は
   * 余白になり、タイムラインを含む要素に当たるので、それも認める。
   */
  function canStartPullAt(x: number, y: number): boolean {
    if (!isIdleAtTop()) return false;
    const section = xdom().timelineSection();
    const target = pullTargetAt(x, y);
    return (
      section !== null && (section.contains(target) || target.contains(section))
    );
  }

  /**
   * プルを続けてよいか。引き下げると一覧が動き、指の位置に X の更新表示などが来ることがあるので、
   * 要素がタイムラインの上かは見ない。途中で開いたダイアログだけを確かめる。
   */
  function canContinuePullAt(x: number, y: number): boolean {
    return (
      isIdleAtTop() && pullTargetAt(x, y).closest('[role="dialog"]') === null
    );
  }

  function runPullGesture(startPath: string, onFailed: () => void): void {
    const finish = (): void => {
      pullRunning = false;
    };
    try {
      const x = Math.round(window.innerWidth / 2);
      const targetY = pullTargetY();
      if (isTyping() || !canStartPullAt(x, targetY)) {
        finish();
        onFailed();
        return;
      }
      const target = pullTargetAt(x, targetY);
      const touchAt = (y: number): Touch =>
        new Touch({
          identifier: 1,
          target,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        });
      const fire = (type: string, y: number, live: boolean): void => {
        const touches = live ? [touchAt(y)] : [];
        dispatchOwnEvent(
          target,
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches,
            targetTouches: touches,
            changedTouches: [touchAt(y)],
          }),
        );
      };
      const startY = Math.max(1, targetY - PULL_START_ABOVE_TARGET_PX);
      const endY = startY + PULL_DISTANCE_PX;
      let y = startY;
      fire("touchstart", y, true);
      const step = (): void => {
        let cancelled = false;
        try {
          const isSamePage = location.pathname === startPath;
          if (!isSamePage || !canContinuePullAt(x, targetY)) {
            // touchend だと更新や操作が成立しうるので、取り消しとして終える
            cancelled = isSamePage;
            fire("touchcancel", y, false);
          } else if (y < endY) {
            y = Math.min(y + PULL_STEP_PX, endY);
            fire("touchmove", y, true);
            setTimeout(step, PULL_STEP_MS);
            return;
          } else {
            fire("touchend", endY, false);
          }
        } catch {
          // 更新の失敗でページを壊さない
        }
        finish();
        if (cancelled) onFailed();
      };
      setTimeout(step, PULL_STEP_MS);
    } catch {
      // 更新の失敗でページを壊さない
      finish();
      onFailed();
    }
  }

  /** 新しい X でタイムラインの取得を起こす合図を送る（Android はプル、デスクトップは「.」キー）。 */
  function sendNewDomRefreshSignal(): void {
    if (isAndroidApp()) dispatchPullToRefresh();
    else dispatchRefreshShortcut();
  }

  /** 新しい X のタブ（button[role=tab]）か。旧 X のタブは div[role=tab]。 */
  function usesRefreshShortcut(): boolean {
    return xdom().selectedTab()?.tagName === "BUTTON";
  }

  /**
   * 新しい X のタイムラインか。投稿のセルが cellInnerDiv ではなく li[data-index]。
   * セルがまだ無いときは判定できないので偽（従来の更新方法へ回る）。
   */
  function isNewTimelineDom(): boolean {
    const section = xdom().timelineSection();
    if (!section) return false;
    return (
      xdom().cellsIn(section).length > 0 &&
      section.querySelector('[data-testid="cellInnerDiv"]') === null
    );
  }

  /**
   * 「.」キーで取得させ、新着を監視する（検索ページ用）。
   * 基準は先に確定する（取得で入る新着が基準に混ざらないように）。
   */
  function triggerShortcutRefresh(): void {
    reportNewPostsFoundWhilePriming();
    sendNewDomRefreshSignal();
    // 取得直後に X が新着を挿入してずれるのを補正する。pin は waitForNewTweet の observer より先に登録する。
    pinScrollTopThenWaitForNewTweet(document.scrollingElement);
  }

  function triggerFollowingRefresh(): void {
    if (usesRefreshShortcut()) {
      sendNewDomRefreshSignal();
    } else {
      window.dispatchEvent(new Event("focus"));
    }
    waitAndClickNewPostsButton();
  }

  function reselectTab(): void {
    const tab = xdom().selectedTab();
    // リンクのタブ（a[role=tab]。探索ページなど）は押すと URL が変わるので押さない。
    if (tab && !xdom().isFollowingTab(tab) && tab.tagName !== "A")
      clickByScript(tab);
  }

  function isSearchPage(): boolean {
    return location.pathname === "/search";
  }

  function isScrollRoundtripPage(): boolean {
    return isSearchPage() || isNotificationsPage();
  }

  function getScrollRoundtripDistance(): number {
    return Math.max(
      SCROLL_ROUNDTRIP_MIN_DISTANCE_PX,
      Math.ceil(window.innerHeight * SCROLL_ROUNDTRIP_VIEWPORT_RATIO),
    );
  }

  /**
   * 先頭へ戻した後、短時間だけ scrollTop = 0 を再主張する（先頭固定）。
   * 戻した直後に X が新規項目を挿入するとスクロール位置がずれるため、
   * DOM 変化・scroll 時に補正する。ユーザー操作の検知か固定時間の経過で解除する。
   */
  function pinScrollTop(scrollingElement: Element): void {
    releaseScrollTopPin?.();

    const section = xdom().timelineSection();
    const repin = (): void => {
      if (scrollingElement.scrollTop > 0) scrollingElement.scrollTop = 0;
    };
    const observer = new MutationObserver(repin);
    observer.observe(section ?? document.body, {
      childList: true,
      subtree: true,
    });
    window.addEventListener("scroll", repin);
    // 自前で送るタッチ（プルの再現）は利用者の操作ではないので、解除しない
    const releaseByUser = (): void => {
      if (!window.__mcxOwnInput) release();
    };
    for (const type of SCROLL_TOP_PIN_RELEASE_EVENTS) {
      window.addEventListener(type, releaseByUser, { passive: true });
    }
    const timeoutId = setTimeout(release, SCROLL_TOP_PIN_MS);

    function release(): void {
      observer.disconnect();
      window.removeEventListener("scroll", repin);
      for (const type of SCROLL_TOP_PIN_RELEASE_EVENTS) {
        window.removeEventListener(type, releaseByUser);
      }
      clearTimeout(timeoutId);
      if (releaseScrollTopPin === release) releaseScrollTopPin = null;
    }
    releaseScrollTopPin = release;
  }

  /** 基準を確定し、基準より新しいポストが既にあれば 1 件として報告する。 */
  function reportNewPostsFoundWhilePriming(): void {
    if (primeNewnessBaseline()) reportNewPostsCount(1);
  }

  /** 先頭固定を先に登録してから新着の監視を始める（監視の observer より先に pin を登録する）。 */
  function pinScrollTopThenWaitForNewTweet(
    scrollingElement: Element | null,
  ): void {
    if (scrollingElement) pinScrollTop(scrollingElement);
    waitForNewTweet();
  }

  /**
   * 通知ページの更新。スクロールせず、X に「非表示から表示へ戻った」と認識させて取得を促す。
   * 実測（Windows）: スクロール往復では取得されず、この方式では約 7ms 後に取得される。
   * 手動更新だけは、ほかのカラムと同じくプル（Android）か「.」キー（デスクトップ）で取得させる。
   * 偽装で直接起きるのは件数の取得で、直前の取得から数秒以内だと一覧は取得されない（実測）。
   * 利用者は続けて操作するので、毎回一覧の取得が起きる方法を使い、使えないときだけ偽装で補う。
   */
  function triggerNotificationsRefresh(isManual: boolean): void {
    // 手動のプルが取得を起こすので、重なった自動更新は見送る
    if (pullRunning) return;
    refreshNotifications(
      isManual && !hasLegacyCells()
        ? sendManualNotificationsSignal
        : sendVisibilitySignal,
    );
  }

  function sendManualNotificationsSignal(): void {
    if (isAndroidApp()) {
      dispatchPullToRefresh(sendVisibilitySignal);
      return;
    }
    const isSent = dispatchRefreshShortcut();
    // 0 件だと新旧の画面を見分けられないので、両方送る
    if (!isSent || !isNewTimelineDom()) sendVisibilitySignal();
  }

  /** 旧 X の画面か（一覧のセルが cellInnerDiv）。 */
  function hasLegacyCells(): boolean {
    return document.querySelector('[data-testid="cellInnerDiv"]') !== null;
  }

  function refreshNotifications(sendSignal: () => void): void {
    // X が自前で取得する前に、先に基準を確定する（取得で入る新着が基準に混ざらないように）。
    // 前回の監視窓の外で入った新着はここで初めて基準より新しいものとして見つかる。
    reportNewPostsFoundWhilePriming();
    sendSignal();
    // 合図の直後に X が新着を挿入してずれるのを補正し、新着を監視する。
    // pinScrollTop は waitForNewTweet() の observer より先に登録する。
    pinScrollTopThenWaitForNewTweet(document.scrollingElement);
  }

  function sendVisibilitySignal(): void {
    const own = {
      visibilityState: Object.getOwnPropertyDescriptor(
        document,
        "visibilityState",
      ),
      hidden: Object.getOwnPropertyDescriptor(document, "hidden"),
    };
    const emit = (): void => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    };
    const setVisibility = (state: "hidden" | "visible"): void => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => state === "hidden",
      });
    };
    // 差し替えは、もともと自前のプロパティがあればそれへ、無ければ削除して元（プロトタイプ）へ戻す。
    const restore = (): void => {
      for (const key of ["visibilityState", "hidden"] as const) {
        const descriptor = own[key];
        if (descriptor) Object.defineProperty(document, key, descriptor);
        else delete (document as unknown as Record<string, unknown>)[key];
      }
    };
    try {
      // 偽装の合図では、開いているメニューなどを閉じさせない
      window.__mcxFakingVisibility = true;
      setVisibility("hidden");
      emit();
      setVisibility("visible");
      emit();
    } catch {
      // 更新の失敗でページを壊さない（下の finally で必ず元へ戻す）
    } finally {
      window.__mcxFakingVisibility = false;
      restore();
    }
    // 実際に非表示のカラム（Android の非アクティブタブなど）では、X に実際の状態を伝え直す。
    if (document.visibilityState === "hidden") {
      try {
        emit();
      } catch {
        // 失敗してもページを壊さない
      }
    }
  }

  /**
   * 検索ページの更新。選択中のタブへの再クリックや新着ボタンは効かないため、
   * 下へスクロールしてから先頭へ戻すことで X にタイムラインを取得し直させる。
   */
  function triggerScrollRoundtrip(): void {
    if (scrollRoundtripRunning) return;
    const scrollingElement = document.scrollingElement;
    if (!scrollingElement) return;

    scrollRoundtripRunning = true;
    // 往復で取得された結果が基準に混ざらないよう、先に基準を確定する。
    // 通知ページでは X が自前で取得するため、前回の監視窓の外で入った新着が
    // ここで初めて基準より新しいものとして見つかる。基準へ取り込む前に報告する。
    reportNewPostsFoundWhilePriming();
    scrollingElement.scrollTop = Math.max(
      scrollingElement.scrollTop,
      getScrollRoundtripDistance(),
    );
    setTimeout(function () {
      // 先頭へ戻す直前に解除する（往復完了後は次の更新を実行できる）。
      scrollRoundtripRunning = false;
      if (!isScrollRoundtripPage()) return;
      scrollToTopByScript(scrollingElement);
      // 戻した直後の新規項目挿入によるずれを補正する。waitForNewTweet() の observer より
      // 先に登録し、isScrolling() による打ち切りが誤作動しないようにする。
      // 先頭へ戻した後に監視を始める（往復中は isScrolling() で打ち切られてしまうため）。
      pinScrollTopThenWaitForNewTweet(scrollingElement);
    }, SCROLL_ROUNDTRIP_WAIT_MS);
  }

  /** DOMRect 互換の矩形を作る（DOMRect が無い環境では同じ形のオブジェクト）。 */
  function toRect(
    x: number,
    y: number,
    width: number,
    height: number,
  ): DOMRect {
    if (typeof DOMRect === "function") return new DOMRect(x, y, width, height);
    return {
      x,
      y,
      width,
      height,
      top: y,
      left: x,
      right: x + width,
      bottom: y + height,
      toJSON() {
        return this;
      },
    } as DOMRect;
  }

  /**
   * タイムラインのセルの親から section の直下の子までの祖先を返す。
   * セルが無い、または祖先が section の子孫として連続して取れなければ null。
   */
  function findTimelineShiftTargets(): Element[] | null {
    const section = xdom().timelineSection();
    if (!section) return null;
    const cell = xdom().cellsIn(section)[0];
    if (!cell) return null;
    const targets: Element[] = [];
    let node = cell.parentElement;
    while (node && node !== section) {
      targets.push(node);
      node = node.parentElement;
    }
    // section へたどり着かなかった（section の外へ抜けた）場合と、セルの親が section 自身の場合は
    // X の想定外の構造として扱う。
    return node === section && targets.length > 0 ? targets : null;
  }

  /**
   * 検索ページの更新。スクロールせず、タイムラインの根元の位置の読み出しを一時的に上へずらして
   * scroll を発火し、少し待って元へ戻して再び scroll を発火することで、X に
   * 「先頭から離れて戻った」と認識させて取得を促す。
   * 実測（Windows）: X の仮想リストは根元の getBoundingClientRect().top からスクロール量を求める。
   * 画面には何も加えない。
   * 戻り値が false のときは必要な要素が無く何もしていない（呼び出し側が従来の往復へ退避する）。
   */
  function triggerSearchShiftRefresh(): boolean {
    // 実行中の再要求は二重に実行しない（従来の往復へも退避しない）。
    if (scrollRoundtripRunning) return true;
    const targets = findTimelineShiftTargets();
    if (!targets) return false;

    // 実行中は常時監視（handleScrollRoundtripPageChange）を止める。必ず finish で下ろす。
    scrollRoundtripRunning = true;
    // 取得された結果が基準に混ざらないよう、先に基準を確定する。
    reportNewPostsFoundWhilePriming();

    const distance = getScrollRoundtripDistance();
    const readRect = Element.prototype.getBoundingClientRect;
    // もともと自前のプロパティがあればそれを退避し、戻すときに復元する。
    const originals = targets.map((el) =>
      Object.getOwnPropertyDescriptor(el, "getBoundingClientRect"),
    );
    const shift = (): void => {
      for (const el of targets) {
        Object.defineProperty(el, "getBoundingClientRect", {
          configurable: true,
          value(this: Element): DOMRect {
            const rect = readRect.call(this);
            return toRect(rect.x, rect.y - distance, rect.width, rect.height);
          },
        });
      }
    };
    const unshift = (): void => {
      targets.forEach((el, i) => {
        const descriptor = originals[i];
        if (descriptor) {
          Object.defineProperty(el, "getBoundingClientRect", descriptor);
        } else {
          delete (el as unknown as Record<string, unknown>)
            .getBoundingClientRect;
        }
      });
    };
    const emitScroll = (): void => {
      window.dispatchEvent(new Event("scroll"));
    };

    let finished = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    // 置き換えは何があっても先に元へ戻す。afterRun が false のとき（中断・失敗）は後処理をしない。
    function finish(afterRun: boolean): void {
      if (finished) return;
      finished = true;
      if (timerId !== null) clearTimeout(timerId);
      try {
        unshift();
      } finally {
        if (cancelSearchShift === cancel) cancelSearchShift = null;
        scrollRoundtripRunning = false;
      }
      if (!afterRun) return;
      try {
        emitScroll();
      } catch {
        // 更新の失敗でページを壊さない
      }
      // 待っている間に別ページへ移っていたら後処理はしない。
      if (!isSearchPage()) return;
      pinScrollTopThenWaitForNewTweet(document.scrollingElement);
    }
    function cancel(): void {
      finish(false);
    }
    cancelSearchShift = cancel;

    try {
      shift();
      emitScroll();
      timerId = setTimeout(() => finish(true), SEARCH_SHIFT_HOLD_MS);
    } catch {
      // 更新の失敗でページを壊さない（置き換えは finish で必ず元へ戻す）
      finish(false);
    }
    return true;
  }

  // --- 手動更新のローディングバー ---
  // 状態遷移は refresh_loading_logic.ts（純粋ロジック）に任せ、ここでは
  // XHR 観測・バー DOM・ポーリングタイマーの副作用だけを扱う。

  const LOADING_BAR_ID = "mcx-refresh-loading-bar";
  const LOADING_STYLE_ID = "mcx-refresh-loading-style";
  const LOADING_BAR_CSS = `
#${LOADING_BAR_ID} { position: fixed; top: 0; left: 0; right: 0; height: 3px; overflow: hidden; pointer-events: none; z-index: 2147483647; }
#${LOADING_BAR_ID} > div { width: 40%; height: 100%; background: #1d9bf0; animation: mcx-refresh-loading-slide 1.1s ease-in-out infinite; }
@keyframes mcx-refresh-loading-slide { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
@media (prefers-reduced-motion: reduce) { #${LOADING_BAR_ID} > div { width: 100%; animation: none; } }
`;

  let loadingState: LoadingState = INITIAL_LOADING_STATE;
  let loadingTimerId: ReturnType<typeof setInterval> | null = null;

  function showLoadingBar(): void {
    const root = document.documentElement;
    if (!document.getElementById(LOADING_STYLE_ID)) {
      const style = document.createElement("style");
      style.id = LOADING_STYLE_ID;
      style.textContent = LOADING_BAR_CSS;
      root.appendChild(style);
    }
    // バーは1要素を使い回す（再更新で2本にしない）
    if (document.getElementById(LOADING_BAR_ID)) return;
    const bar = document.createElement("div");
    bar.id = LOADING_BAR_ID;
    bar.setAttribute("aria-hidden", "true");
    bar.appendChild(document.createElement("div"));
    root.appendChild(bar);
  }

  function hideLoadingBar(): void {
    document.getElementById(LOADING_BAR_ID)?.remove();
  }

  function stopLoadingTimer(): void {
    if (loadingTimerId === null) return;
    clearInterval(loadingTimerId);
    loadingTimerId = null;
  }

  /** 消す条件を評価し、非 active になったらバーとタイマーを片付ける。 */
  function evaluateLoading(): void {
    loadingState = evaluate(loadingState, Date.now(), location.pathname);
    if (!loadingState.active) {
      hideLoadingBar();
      stopLoadingTimer();
    }
  }

  function startRefreshLoading(): void {
    loadingState = startLoading(loadingState, Date.now(), location.pathname);
    showLoadingBar();
    if (loadingTimerId === null) {
      loadingTimerId = setInterval(evaluateLoading, POLL_INTERVAL_MS);
    }
  }

  /**
   * タイムライン取得の応答（429/403、またはレート制限ヘッダーが揃った応答）を Rust へ報告する。
   * 自動更新の自動停止の入力になる。API レート制限モニターの設定（apiRateLimitMonitorEnabled）
   * とは無関係に動く。
   */
  function reportTimelineResponse(
    status: number | undefined,
    headersRaw: string | undefined,
  ): void {
    const report = buildTimelineResponseReport(status, headersRaw);
    if (!report) return;
    const invoke =
      window.__TAURI_INTERNALS__?.invoke ??
      window.__TAURI__?.core?.invoke ??
      window.__TAURI__?.invoke;
    if (invoke) {
      // label は渡さない。実際の送信元 WebView（呼び出し元）は Rust 側が
      // caller.label() で判定するため、JS が自己申告する必要も権限も無い。
      invoke("report_timeline_response", { ...report }).catch(() => {});
      return;
    }
    // Android: ネイティブ WebView には Tauri IPC が無いため、既存の API レート制限ブリッジへ
    // kind を付けて送る（ネイティブは中身を解釈せず Rust へ渡すだけ）。
    window.__mcxApiRateLimitBridge?.postMessage(
      JSON.stringify({
        type: "reportApiRateLimit",
        payload: JSON.stringify({ kind: "timelineResponse", ...report }),
      }),
    );
  }

  function handleTimelineXhrEvent(event: {
    type: "start" | "finish";
    id: number;
    status?: number;
    headersRaw?: string;
  }): void {
    loadingState =
      event.type === "start"
        ? requestStarted(loadingState, event.id)
        : requestFinished(loadingState, event.id);
    if (event.type === "start") {
      timelineRequestPaths.set(event.id, location.pathname);
    } else {
      onTimelineRequestFinished(event.id, event.status);
      reportTimelineResponse(event.status, event.headersRaw);
    }
  }

  function disposeRefreshLoading(): void {
    stopLoadingTimer();
    loadingState = INITIAL_LOADING_STATE;
    hideLoadingBar();
    document.getElementById(LOADING_STYLE_ID)?.remove();
    if (window.__mcxTimelineXhrListener === handleTimelineXhrEvent) {
      window.__mcxTimelineXhrListener = undefined;
    }
  }

  type LoadingXhr = XMLHttpRequest & { __mcxLoadingUrl?: string };
  let nextTimelineXhrId = 1;

  // 更新に伴うタイムライン取得の開始・完了を観測する（旧 X は XHR、新しい X は fetch）。
  // 監視設定に左右されないよう、api_rate_limit_monitor とは別フラグで1回だけパッチし、
  // 再注入時は listener だけ差し替える。
  function installTimelineXhrObserver(): void {
    if (window.__mcxLoadingXhrPatched) return;
    window.__mcxLoadingXhrPatched = true;

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (
      this: LoadingXhr,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      try {
        this.__mcxLoadingUrl = typeof url === "string" ? url : url.toString();
      } catch {
        // 観測の失敗で元の通信を壊さない
      }
      return (
        origOpen as unknown as (
          this: XMLHttpRequest,
          method: string,
          url: string | URL,
          ...rest: unknown[]
        ) => void
      ).call(this, method, url, ...rest);
    } as typeof XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.send = function (
      this: LoadingXhr,
      ...args: unknown[]
    ) {
      try {
        const url = this.__mcxLoadingUrl;
        if (typeof url === "string" && isTimelineRequestUrl(url)) {
          const id = nextTimelineXhrId++;
          window.__mcxTimelineXhrListener?.({ type: "start", id });
          // error / abort / timeout も含めて loadend に一本化する
          this.addEventListener("loadend", () => {
            try {
              window.__mcxTimelineXhrListener?.({
                type: "finish",
                id,
                status: this.status,
                headersRaw: this.getAllResponseHeaders(),
              });
            } catch {
              // 観測の失敗で元の通信を壊さない
            }
          });
        }
      } catch {
        // 観測の失敗で元の通信を壊さない
      }
      return (
        origSend as unknown as (
          this: XMLHttpRequest,
          ...args: unknown[]
        ) => void
      ).apply(this, args);
    } as typeof XMLHttpRequest.prototype.send;
  }

  /** Headers を getAllResponseHeaders() と同じ形式（\r\n 区切り）の文字列にする。 */
  function headersToRaw(headers: Headers): string {
    let raw = "";
    headers.forEach((value, key) => {
      raw += `${key}: ${value}\r\n`;
    });
    return raw;
  }

  function fetchInputUrl(input: RequestInfo | URL): string {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.toString();
    return input.url;
  }

  // 新しい X はタイムライン取得に fetch を使う。応答のステータスとヘッダーだけを読み
  // （本文は読まない・clone しない）、呼び出し側には元の Promise をそのまま返す。
  function installTimelineFetchObserver(): void {
    if (window.__mcxLoadingFetchPatched) return;
    if (typeof window.fetch !== "function") return;
    window.__mcxLoadingFetchPatched = true;

    const origFetch = window.fetch;
    window.fetch = function (
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const promise = origFetch.call(this, input, init);
      try {
        const url = fetchInputUrl(input);
        if (isTimelineRequestUrl(url)) {
          const id = nextTimelineXhrId++;
          window.__mcxTimelineXhrListener?.({ type: "start", id });
          const finish = (status: number, headersRaw: string): void => {
            try {
              window.__mcxTimelineXhrListener?.({
                type: "finish",
                id,
                status,
                headersRaw,
              });
            } catch {
              // 観測の失敗で元の通信を壊さない
            }
          };
          // 拒否は finish に一本化する（元の Promise の拒否は呼び出し側へそのまま伝わる）。
          promise.then(
            (response) =>
              finish(response.status, headersToRaw(response.headers)),
            () => finish(0, ""),
          );
        }
      } catch {
        // 観測の失敗で元の通信を壊さない
      }
      return promise;
    } as typeof window.fetch;
  }

  function triggerReload(scrollToTop?: boolean): void {
    // 拡大表示中の自動更新（引数なし）は次の周期へ持ち越す。手動の更新は止めない
    if (!scrollToTop && window.__mcxMediaPreviewHold === true) return;
    if (scrollToTop && document.scrollingElement) {
      scrollToTopByScript(document.scrollingElement);
    }
    correctExternalScrollOffset();
    if (isScrolling()) return;
    // 手動更新（scrollToTop あり）のときだけ出す。スキップされる更新では出さない。
    if (scrollToTop) startRefreshLoading();

    if (isNotificationsPage()) {
      triggerNotificationsRefresh(scrollToTop === true);
      return;
    }
    if (isSearchPage()) {
      // 新しい X の検索は位置の読み出しやスクロール往復では取得されない（実測）。「.」キーで取得させる。
      // 結果が 0 件だと新しい X かを判定できないが、Android ではどちらの方式も効かないので旧画面でなければプルを使う。
      if (isNewTimelineDom() || (isAndroidApp() && !hasLegacyCells())) {
        triggerShortcutRefresh();
        return;
      }
      // タイムラインの根元が見つからないときだけ従来のスクロール往復で更新する。
      // 往復の監視の開始は先頭へ戻した後（triggerScrollRoundtrip 内）。
      if (!triggerSearchShiftRefresh()) triggerScrollRoundtrip();
      return;
    }

    if (isFollowingTabActive()) {
      triggerFollowingRefresh();
    } else {
      reselectTab();
      // 「おすすめ」タブの場合はフォロー中と同様に最新取得用のボタンが表示される場合があるためここに対応を入れておく
      waitAndClickNewPostsButton();
    }

    // トリガー実行後、見たことのある最新を基準にして、それより新しいポストの出現を監視する
    waitForNewTweet();
  }

  // DOM 変化は共有ハブ（dom_observer.ts）を使わず、独自の MutationObserver で監視する。
  // ハブは requestAnimationFrame でまとめて配信するため、描画されていないカラム
  // （Android の非アクティブタブ、ダイアログ表示中に退避したカラム）では止まり、
  // 見ていないカラムの新着報告が表示されるまで遅れてしまう。
  function subscribeDomChanges(callback: () => void): () => void {
    const observer = new MutationObserver(callback);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  /** ユーザー入力・スクロール・DOM 変化の常時監視を始め、解除関数を返す。 */
  function startWatchers(): () => void {
    const onUserInput = (event: Event): void => {
      if (window.__mcxOwnInput) return;
      // 縦に動かないホイール（カラム群の横スクロール。scroll_event.ts が親へ中継する）は
      // カラム内のスクロール操作ではないので数えない。数えると、横スクロール直後の X の挿入が
      // ユーザー扱いになり、ずれたまま固着する。
      if (event.type === "wheel" && (event as WheelEvent).deltaY === 0) return;
      lastUserInputAt = Date.now();
    };
    const onPointerDown = (event: Event): void => {
      if (window.__mcxOwnInput) return;
      pointerHeld = true;
      touchActiveAt = event.type === "touchstart" ? Date.now() : null;
    };
    const onTouchMove = (): void => {
      if (window.__mcxOwnInput) return;
      touchActiveAt = Date.now();
    };
    const onPointerUp = (): void => {
      if (window.__mcxOwnInput) return;
      pointerHeld = false;
      lastUserInputAt = Date.now();
      // 触れている間に X が挿入したずれを、離した後に戻す
      setTimeout(correctExternalScrollOffset, 0);
    };
    // リンクや画像のドラッグでは mouseup が来ない。dragend も、元の要素が一覧から消えると window へ
    // 届かないので、ボタンを押していない移動でも解除する。pointercancel は、タッチでは指を触れたまま
    // スクロールが始まったときにも出るので使わない。
    const onMouseMove = (event: Event): void => {
      if (pointerHeld && (event as MouseEvent).buttons === 0) onPointerUp();
    };
    const onTyped = (event: Event): void => {
      if (window.__mcxOwnInput || !xdom().isEditableTarget(event.target))
        return;
      lastTypedAt = Date.now();
      if (event.type === "compositionstart") composingTarget = event.target;
      if (event.type === "compositionend") composingTarget = null;
    };
    const onNavigation = (): void => {
      lastNavigationAt = Date.now();
      navigationCount++;
    };
    const pointerDownEvents = ["mousedown", "touchstart"] as const;
    const pointerUpEvents = [
      "mouseup",
      "touchend",
      "touchcancel",
      "dragend",
      "blur",
    ] as const;
    const typingEvents = [
      "input",
      "keydown",
      "compositionstart",
      "compositionend",
    ] as const;
    // X 自身が処理する更新操作（選択中タブ・新着ピルのクリック、「.」キー）は
    // triggerReload を通らないため、ここでもバーを出す。
    const onRefreshClick = (event: Event): void => {
      if (window.__mcxOwnInput) return;
      if (isLoadingRefreshClickTarget(event.target)) startRefreshLoading();
    };
    const onRefreshKeydown = (event: Event): void => {
      if (window.__mcxOwnInput) return;
      if (isLoadingRefreshShortcut(event as KeyboardEvent)) {
        startRefreshLoading();
      }
    };
    const refreshListenerOptions = { capture: true, passive: true } as const;
    const passiveListenerOptions = { passive: true } as const;
    // 登録と解除で同じ表を使う（登録順 = 解除順）。
    const listeners: ReadonlyArray<
      readonly [string, EventListener, AddEventListenerOptions | undefined]
    > = [
      ["click", onRefreshClick, refreshListenerOptions],
      ["keydown", onRefreshKeydown, refreshListenerOptions],
      ...SCROLL_TOP_PIN_RELEASE_EVENTS.map(
        (type) => [type, onUserInput, passiveListenerOptions] as const,
      ),
      ...pointerDownEvents.map(
        (type) => [type, onPointerDown, passiveListenerOptions] as const,
      ),
      ...pointerUpEvents.map(
        (type) => [type, onPointerUp, passiveListenerOptions] as const,
      ),
      ["mousemove", onMouseMove, passiveListenerOptions],
      ["touchmove", onTouchMove, passiveListenerOptions],
      // X が伝播を止めても届くよう capture で受ける
      ...typingEvents.map(
        (type) => [type, onTyped, refreshListenerOptions] as const,
      ),
      ["popstate", onNavigation, undefined],
      ["scroll", handleScrollRoundtripPageChange, passiveListenerOptions],
    ];
    for (const [type, handler, options] of listeners) {
      window.addEventListener(type, handler, options);
    }

    let unsubscribeDom: (() => void) | null = null;
    const startDom = (): void => {
      unsubscribeDom = subscribeDomChanges(handleScrollRoundtripPageChange);
    };
    if (document.body) startDom();
    else document.addEventListener("DOMContentLoaded", startDom);

    return function dispose(): void {
      for (const [type, handler, options] of listeners) {
        window.removeEventListener(type, handler, options);
      }
      document.removeEventListener("DOMContentLoaded", startDom);
      unsubscribeDom?.();
    };
  }

  window.__multiColumnX =
    window.__multiColumnX || ({} as Window["__multiColumnX"]);
  // 多重注入（単体テストでのモジュール再読み込みを含む）に備え、前回の監視を解除してから登録する。
  window.__multiColumnX.disposeAutoReloadWatchers?.();
  installTimelineXhrObserver();
  installTimelineFetchObserver();
  window.__mcxTimelineXhrListener = handleTimelineXhrEvent;
  window.__multiColumnX.triggerReload = triggerReload;
  pageNewness.enter(currentPageKey());
  const disposeWatchers = startWatchers();
  window.__multiColumnX.disposeAutoReloadWatchers = function (): void {
    disposeWatchers();
    stopNewTweetWatch?.();
    stopNewPostsButtonWatch?.();
    cancelSearchShift?.();
    disposeRefreshLoading();
  };
})();
