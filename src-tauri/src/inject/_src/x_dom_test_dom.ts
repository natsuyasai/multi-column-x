// x_dom のテストと、x_dom を使う各 inject スクリプトのテストが共有する合成 DOM。
// テスト専用（inject エントリではない）。X の実画面で観測した構造を再現する。
// ユーザー名・本文はダミー。新 DOM はホーム・通知・投稿・タブ・新着ピル・投稿詳細、旧 DOM は投稿・セル・タブ・ホーム。

function html(markup: string): HTMLElement {
  const template = document.createElement("template");
  template.innerHTML = markup.trim();
  return template.content.firstElementChild as HTMLElement;
}

// ---------------------------------------------------------------------------
// 新 DOM: 投稿
// ---------------------------------------------------------------------------

export interface PostOptions {
  user?: string;
  id?: string;
  text?: string;
  /** リポストした人（-social の要素を作る） */
  reposter?: string;
  /** 広告（-promoted の要素を作る） */
  promoted?: boolean;
  /** 引用（-attachments の中に引用の入れ物を作る。video で引用内に動画を置く） */
  quoted?: { user: string; id: string; video?: boolean };
  /** 写真の枚数 */
  photos?: number;
  /** 動画。true は再生前のプレイヤー、"playing" は再生中（操作の帯あり）、"mobile" はモバイル版 X の再生前 */
  video?: boolean | "playing" | "mobile";
  /** GIF（再生前から src を持つ video） */
  gif?: boolean;
  /** リンクカード */
  card?: boolean;
}

function photoHtml(user: string, id: string, count: number): string {
  const items = Array.from(
    { length: count },
    (_, i) =>
      `<div><a href="/${user}/status/${id}/photo/${i + 1}" aria-label="画像"><img src="https://pbs.twimg.com/media/key${i + 1}?format=jpg&name=large"></a></div>`,
  ).join("");
  return `<div><div><div>${items}</div></div></div>`;
}

const VIDEO_POSTER = "https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg";

/** 再生前の動画の重ね表示: 全面の透明ボタン（tabindex=-1）・中央の再生ボタン・下端の進行バーと時間。 */
function pendingOverlayHtml(): string {
  return `<div>
      <div><button aria-label="再生" tabindex="-1"></button></div>
      <div><img src="${VIDEO_POSTER}"><div><button type="button" aria-label="再生"><span><svg></svg></span></button></div></div>
      <div><div></div><div>00:19</div></div>
    </div>`;
}

/**
 * モバイル版 X（Android の WebView）の再生前の重ね表示。全面ボタンは tabindex 無しで表示され（svg なし）、
 * tabindex=-1 の再生ボタンは display:none。中央の再生ボタンだけが svg を持つ。
 */
function mobilePendingOverlayHtml(): string {
  return `<div data-slot="xds-context-menu-trigger">
      <div style="display:contents"><button aria-label="メディアを表示" type="button"></button><button aria-label="再生" tabindex="-1" type="button" style="display:none"></button></div>
      <div><img src="${VIDEO_POSTER}"><div><button aria-label="再生" data-slot="xds-button" type="button"><span><svg></svg></span></button></div></div>
      <div><div></div><div>00:19</div></div>
    </div>`;
}

/** 再生中の動画の重ね表示: 全面ボタンは一時停止、下端に操作の帯（role=slider とボタン列）。 */
function playingOverlayHtml(): string {
  return `<div>
      <div><button aria-label="一時停止" tabindex="-1"></button></div>
      <div class="band">
        <div role="group" aria-label="再生位置指定バー"><div role="slider" aria-label="再生位置指定バー" aria-valuenow="3" aria-valuemax="19" tabindex="0"></div></div>
        <div><button aria-label="一時停止"></button><div>00:03</div><button aria-label="ミュート" aria-haspopup="dialog"></button><button aria-label="設定" aria-haspopup="menu"></button><button aria-label="全画面表示"></button></div>
      </div>
    </div>`;
}

function videoHtml(state: boolean | "playing" | "mobile" = false): string {
  const overlays = {
    playing: playingOverlayHtml,
    mobile: mobilePendingOverlayHtml,
    pending: pendingOverlayHtml,
  };
  const overlay = overlays[typeof state === "string" ? state : "pending"]();
  return `<div role="group" aria-label="動画"><div>
    <video poster="${VIDEO_POSTER}" preload="none" playsinline></video>
    ${overlay}
  </div></div>`;
}

/** GIF: div[role=group] は無く、再生前から video に src がある。 */
function gifHtml(): string {
  return `<div><div>
    <video src="https://video.twimg.com/tweet_video/Gif1.mp4" poster="https://pbs.twimg.com/tweet_video_thumb/Gif1?format=webp" disablepictureinpicture preload="none"></video>
    <div>
      <button aria-label="再生" tabindex="-1"></button>
      <div><img src="https://pbs.twimg.com/tweet_video_thumb/Gif1?format=webp"></div>
      <div><div><button aria-label="再生"><span><svg></svg></span></button></div></div>
    </div>
  </div></div>`;
}

function cardHtml(): string {
  return `<div>
    <a href="https://t.co/abc"><div><img src="https://pbs.twimg.com/card_img/1/k?format=jpg&name=medium"></div><div><div>title</div></div></a>
    <a href="https://t.co/abc">example.com</a>
  </div>`;
}

function quoteHtml(user: string, id: string, video = false): string {
  const media = video ? videoHtml() : photoHtml(user, id, 1);
  return `<div id="q${id}" role="link" tabindex="0" data-slot="embedded-tweet-frame" data-navigation-stop aria-labelledby="q${id}" data-href="/${user}/status/${id}">
    <a aria-hidden="true" tabindex="-1" href="/${user}/status/${id}"></a>
    <article><div><div>quote author</div></div><div><span>quote text</span></div>${media}</article>
  </div>`;
}

/** 新 DOM の投稿（div[role=article]。time 要素は無い）。aria-labelledby は存在する部品の ID だけを指す。 */
export function buildPost(options: PostOptions = {}): HTMLElement {
  const user = options.user ?? "alice";
  const id = options.id ?? "1900000000000000001";
  const p = `p${id}`;
  const parts: string[] = [];
  const labels: string[] = [];
  const add = (suffix: string, markup: string): void => {
    labels.push(`${p}-${suffix}`);
    parts.push(markup);
  };
  if (options.promoted) {
    add(
      "promoted",
      `<div id="${p}-promoted"><span>プロモーション</span></div>`,
    );
  }
  if (options.reposter) {
    add(
      "social",
      `<div id="${p}-social"><span></span><div><a href="/${options.reposter}">${options.reposter}さんがリポスト</a></div></div>`,
    );
  }
  add(
    "author",
    `<div id="${p}-author"><a href="/${user}"><div dir="auto">${user}</div></a><a href="/${user}"><span dir="ltr">@${user}</span></a></div>`,
  );
  add(
    "time",
    `<a id="${p}-time" href="/${user}/status/${id}" data-base-ui-tooltip-trigger>1時間</a>`,
  );
  add("text", `<span id="${p}-text">${options.text ?? "本文"}</span>`);
  const media: string[] = [];
  if (options.photos) media.push(photoHtml(user, id, options.photos));
  if (options.video) media.push(videoHtml(options.video));
  if (options.gif) media.push(gifHtml());
  if (options.card) media.push(cardHtml());
  if (options.quoted)
    media.push(
      quoteHtml(options.quoted.user, options.quoted.id, options.quoted.video),
    );
  if (media.length > 0) {
    add("attachments", `<div id="${p}-attachments">${media.join("")}</div>`);
  }
  add(
    "counts",
    `<div id="${p}-counts" role="group" aria-label="2件の返信"><button type="button"></button><button type="button" data-base-ui-tooltip-trigger aria-label="このポストを説明する"><span><svg data-icon="icon-logo-grok" role="img" aria-hidden="true"></svg></span></button></div>`,
  );
  return html(`<div role="article" tabindex="0" data-navigation-stop data-href="/${user}/status/${id}" aria-labelledby="${labels.join(" ")}">
    <a href="/${user}/status/${id}" aria-hidden="true" tabindex="-1"></a>
    <article role="none">${parts.join("")}</article>
  </div>`);
}

/** 新 DOM の仮想リストのセル（section ul > li[data-index]）。 */
export function buildCell(index: number, content: Element): HTMLElement {
  const li = html(
    `<li data-index="${index}" style="left:0; position:absolute; top:0; transform:translateY(${index * 200}px)"></li>`,
  );
  li.appendChild(content);
  return li;
}

/** 新着ピル（section の role=status の中の button[aria-keyshortcuts="."]）。count が null なら空の入れ物だけ。 */
function buildNewPostsPill(count: number | null): HTMLElement {
  const inner =
    count === null
      ? ""
      : `<button type="button" aria-keyshortcuts="." tabindex="0"><span aria-hidden="true"><svg data-icon="icon-chevron-up-md"></svg></span><span>${count}件のポストを表示</span></button>`;
  return html(
    `<div role="status" data-top-chrome-follow><div style="opacity:1; transform:none">${inner}</div></div>`,
  );
}

/**
 * モバイル版（狭い幅）の新着ピル。role=status も aria-keyshortcuts も無く、
 * 投稿のリスト（ul）の外の absolute な div の中に、アバターの img を持つ button として置かれる。
 */
export function buildMobileNewPostsPill(
  count: number,
  withShortcut = false,
): HTMLElement {
  return html(
    `<div style="position:absolute"><div><button type="button"${withShortcut ? ' aria-keyshortcuts="."' : ""} tabindex="0"><img src="https://pbs.twimg.com/profile_images/1/a.jpg"><img src="https://pbs.twimg.com/profile_images/2/b.jpg"><img src="https://pbs.twimg.com/profile_images/3/c.jpg"><span>${count}件のポストを表示</span></button></div></div>`,
  );
}

/** タイムラインの section。posts は投稿（または通知など li の中身）で、先頭から data-index を振る。 */
export function buildTimelineSection(
  contents: Element[],
  options: {
    pill?: number | null;
    mobilePill?: number;
    /** モバイル版のピルに aria-keyshortcuts="." を付ける（role=status は無い PC の狭いカラム） */
    mobilePillShortcut?: boolean;
    label?: string;
  } = {},
): HTMLElement {
  const section = html(
    `<section aria-labelledby="tl-heading"><h2 id="tl-heading"></h2><div data-suspense-reveal><div class="rel"><div><ul style="position:relative"></ul></div></div></div></section>`,
  );
  const reveal = section.querySelector("[data-suspense-reveal]") as HTMLElement;
  if (options.pill !== undefined) {
    reveal.insertBefore(buildNewPostsPill(options.pill), reveal.firstChild);
  }
  if (options.mobilePill !== undefined) {
    const rel = section.querySelector(".rel") as HTMLElement;
    rel.insertBefore(
      buildMobileNewPostsPill(options.mobilePill, options.mobilePillShortcut),
      rel.firstChild,
    );
  }
  const ul = section.querySelector("ul") as HTMLElement;
  contents.forEach((c, i) => ul.appendChild(buildCell(i, c)));
  return section;
}

// ---------------------------------------------------------------------------
// 新 DOM: タブ
// ---------------------------------------------------------------------------

export interface TabListOptions {
  /** ホームは button、通知は a */
  tag?: "button" | "a";
  selectedIndex?: number;
  /** aria-haspopup="menu" と aria-expanded を持たせるタブ（フォロー中） */
  followingIndex?: number;
}

/** 新 DOM のタブ列。ラベルは二重描画（textContent は「ラベルラベル」になる）。 */
export function buildTabList(
  labels: string[],
  options: TabListOptions = {},
): HTMLElement {
  const tag = options.tag ?? "button";
  const selected = options.selectedIndex ?? 0;
  const tabs = labels
    .map((label, i) => {
      const following =
        i === options.followingIndex
          ? ' aria-haspopup="menu" aria-expanded="false" data-pinned-timeline="following"'
          : "";
      const href = tag === "a" ? ` href="/notifications/${i}"` : "";
      return `<${tag} role="tab" aria-selected="${i === selected}"${following}${href}><span><span aria-hidden="true">${label}${i === options.followingIndex ? "<span><svg></svg></span>" : ""}</span><span><span><span>${label}</span></span></span><span aria-hidden="true" data-tab-underline></span></span></${tag}>`;
    })
    .join("");
  return html(
    `<div role="tablist" data-orientation="horizontal">${tabs}</div>`,
  );
}

// ---------------------------------------------------------------------------
// 新 DOM: ホーム・通知・投稿詳細（app-frame 全体）
// ---------------------------------------------------------------------------

function navHtml(): string {
  return `<nav aria-label="メインメニュー">
    <a href="/home" aria-label="ホーム"><svg></svg></a>
    <a href="/explore" aria-label="調べたいものを検索"><svg></svg></a>
    <a href="/notifications" aria-label="通知"><svg></svg></a>
    <a href="/i/chat" aria-label="チャット"><svg></svg></a>
    <a href="/i/grok" aria-label="Grok"><svg></svg></a>
  </nav>`;
}

function topBarRowHtml(title?: string): string {
  const heading = title
    ? `<h1>${title}</h1>`
    : '<a href="/home" aria-label="X"><svg></svg></a>';
  const trailing = title
    ? '<a href="/settings/notifications" aria-label="設定"><svg></svg></a>'
    : '<div><a href="/i/premium_sign_up">購入する</a></div>';
  return `<div class="topbar"><div><button aria-label="アカウントメニュー"></button></div>${heading}${trailing}</div>`;
}

/**
 * 狭い幅の下部ナビを、下へスクロールしたときの縮んだ形にする（実測 2026-12-20、Chrome 幅 360）。
 * X はリンク（a[href]）を button に置き換え、ホーム以外を幅 0 にする。nav には data-bottom-bar があり、
 * アイコンは svg[data-icon] で区別できる。
 */
export function collapseBottomNav(frame: HTMLElement): void {
  const nav = frame.querySelector<HTMLElement>(".contents nav");
  if (!nav) return;
  nav.setAttribute("data-bottom-bar", "");
  nav.innerHTML = `<div><button type="button" aria-label="ホーム"><svg data-icon="icon-home-fill"></svg></button></div>
    <div inert><button type="button" aria-label="話題を検索"><svg data-icon="icon-search"></svg></button></div>
    <div inert><button type="button" aria-label="通知"><svg data-icon="icon-bell"></svg></button></div>`;
}

export interface AppFrameOptions {
  /** 左カラムの枝（幅 >=512 で描画。狭い幅では nav を持たない） */
  leftColumn?: boolean;
  /** 下部の枝（nav と FAB。幅 <512 のみ） */
  bottomBranch?: boolean;
  /** 右サイドバーの aside（幅 >=1024） */
  aside?: boolean;
  /** main 内のインライン投稿欄（form > textarea） */
  inlineComposer?: boolean;
  /** header のタイトル。指定すると通知のトップバー行（アバター/見出し/設定）にする */
  title?: string;
  /** 通知のように a[role=tab] にする */
  tabTag?: "button" | "a";
  /** タイムラインの中身（投稿など）。省略時は投稿 2 件 */
  contents?: Element[];
  /** 新着ピルの件数（null で空の入れ物、undefined で入れ物なし） */
  pill?: number | null;
  /** header を持たないページ見出し（投稿詳細・検索）にする */
  noHeader?: boolean;
}

/** 新 DOM の app-frame 全体。document.body へ追加して使う。 */
export function buildAppFrame(options: AppFrameOptions = {}): HTMLElement {
  const frame = html(`<div id="app-frame"></div>`);
  const grid = html(`<div class="grid"></div>`);
  if (options.leftColumn) {
    grid.appendChild(
      html(`<div class="hidden sm:block"><div class="sticky">
        <div><a href="/home" aria-label="X"><svg></svg></a></div>
        <div>${navHtml()}<div><a href="/compose/post" aria-label="ポスト"></a></div></div>
        <div><button aria-label="アカウントメニュー"></button></div>
      </div></div>`),
    );
  } else {
    // 幅 350: 左カラムの枝は DOM にあるが nav は描画されない
    grid.appendChild(
      html(`<div class="hidden sm:block"><div class="sticky"></div></div>`),
    );
  }
  const col = html(`<div class="col-start-2"></div>`);
  const main = html(`<main><div></div></main>`);
  const inner = main.firstElementChild as HTMLElement;
  if (!options.noHeader) {
    const tabs = buildTabList(["おすすめ", "フォロー中"], {
      tag: options.tabTag,
      followingIndex: options.tabTag === "a" ? undefined : 1,
    });
    const header = html(
      `<header><h1 class="sr-only">ホーム</h1>${topBarRowHtml(options.title)}<div><div></div></div></header>`,
    );
    (header.lastElementChild!.firstElementChild as HTMLElement).appendChild(
      tabs,
    );
    inner.appendChild(header);
  } else {
    inner.appendChild(
      html(
        `<div class="sticky"><button aria-label="戻る"></button><form><input type="search"></form></div>`,
      ),
    );
  }
  if (options.inlineComposer) {
    inner.appendChild(
      html(
        `<div class="hidden sm:block"><form><textarea placeholder="いまどうしてる?"></textarea></form></div>`,
      ),
    );
  }
  const contents = options.contents ?? [
    buildPost({ id: "1900000000000000002" }),
    buildPost({ id: "1900000000000000001" }),
  ];
  inner.appendChild(buildTimelineSection(contents, { pill: options.pill }));
  col.appendChild(main);
  if (options.aside) {
    col.appendChild(html(`<aside><div>検索・トレンド</div></aside>`));
  }
  grid.appendChild(col);
  frame.appendChild(grid);
  if (options.bottomBranch) {
    frame.appendChild(
      html(`<div class="contents"><div class="sticky">
        <button aria-label="ポスト"></button>
        ${navHtml()}
      </div></div>`),
    );
  }
  return frame;
}

/** ホーム（幅 350）: 下部の枝（nav と FAB）、トップバー行、tablist、インライン投稿欄は DOM にあるが左カラムの nav は無い。 */
export function buildHomeNarrow(): HTMLElement {
  return buildAppFrame({
    bottomBranch: true,
    inlineComposer: true,
    pill: null,
  });
}

/** ホーム（幅 700）: 左カラムの nav と投稿欄。 */
export function buildHomeWide(): HTMLElement {
  return buildAppFrame({ leftColumn: true, inlineComposer: true, pill: null });
}

/** ホーム（幅 1100）: 左カラム・投稿欄・右サイドバー。 */
export function buildHomeWithAside(): HTMLElement {
  return buildAppFrame({
    leftColumn: true,
    inlineComposer: true,
    aside: true,
    pill: null,
  });
}

/** 通知（幅 350）: トップバー行が「アバター / 見出し / 設定」、タブは a、li にいいね通知とメンション。 */
export function buildNotificationsNarrow(): HTMLElement {
  return buildAppFrame({
    bottomBranch: true,
    title: "通知",
    tabTag: "a",
    contents: [
      buildNotificationLink("1900000000000000009"),
      buildPost({ id: "1900000000000000008" }),
    ],
  });
}

/** いいね等の通知（div[role=link][data-href]。時刻・time 要素は無い）。 */
export function buildNotificationLink(targetId: string): HTMLElement {
  return html(`<div role="link" tabindex="0" data-navigation-stop data-href="/me/status/${targetId}" aria-labelledby="n${targetId}">
    <a aria-hidden="true" href="/me/status/${targetId}" tabindex="-1"></a>
    <article aria-labelledby="n${targetId}"><span id="n${targetId}">bobさんがあなたのポストをいいねしました</span></article>
  </div>`);
}

export interface NotificationFixture {
  /** 通知の ID（notification- の後ろ）。同じ通知でも X が作り直すことがある。 */
  id: string;
  /** X が通知ごとに持つ時刻（ms）。 */
  timeMs: number;
  /** 返信の通知なら、返信の投稿の status ID。 */
  replyId?: string;
}

/** 要素に、通知のデータを持つ React の fiber を結び付ける（実 DOM と同じく親へ .return で辿る）。 */
function attachNotificationFiber(
  el: Element,
  { id, timeMs }: NotificationFixture,
  legacy = false,
): void {
  const entryId = `notification-${id}`;
  const entry = legacy
    ? { entryId, sortIndex: String(timeMs) }
    : { entry_id: entryId, sort_index: String(timeMs) };
  const entryFiber = { memoizedProps: { entry }, return: null };
  const idFiber = { memoizedProps: { value: entryId }, return: entryFiber };
  (el as unknown as Record<string, unknown>)["__reactFiber$test"] = {
    memoizedProps: {},
    return: idFiber,
  };
}

/** 表示直後の通知のセル（React が結び付く前。fiber が無い）。 */
export function buildUnassembledNotificationCell(
  index: number,
  { id, replyId }: NotificationFixture,
): HTMLElement {
  return buildCell(
    index,
    replyId ? buildPost({ id: replyId }) : buildNotificationLink(id),
  );
}

/** 画面の組み立ての完了。実機では fiber が付くのと同時に通知の文言も変わる。 */
export function assembleNotificationCell(
  cell: HTMLElement,
  notification: NotificationFixture,
): void {
  attachNotificationFiber(cell.firstElementChild as Element, notification);
  const label = cell.querySelector("span[id^='n']");
  if (label) label.textContent = `${notification.id}さんがいいねしました`;
}

export function buildNotificationCell(
  index: number,
  notification: NotificationFixture,
): HTMLElement {
  const cell = buildUnassembledNotificationCell(index, notification);
  assembleNotificationCell(cell, notification);
  return cell;
}

/**
 * 表示中の通知の時刻だけが新しくなった状態にする。実機では、DOM 要素から辿れる fiber は更新前のまま残り、
 * 新しい値はその alternate（React が交互に使うもう一方の fiber）にある。
 */
export function updateNotificationTimeInAlternate(
  cell: HTMLElement,
  notification: NotificationFixture,
): void {
  interface TestFiber {
    return: TestFiber | null;
    alternate?: unknown;
  }
  const el = cell.firstElementChild as unknown as Record<string, TestFiber>;
  let fiber = el["__reactFiber$test"];
  while (fiber.return) fiber = fiber.return;
  fiber.alternate = {
    memoizedProps: {
      entry: {
        entry_id: `notification-${notification.id}`,
        sort_index: String(notification.timeMs),
      },
    },
    return: null,
  };
}

/** 従来の画面の通知のセル。返信の時刻の表示（time[datetime]）は秒単位。 */
export function buildLegacyNotificationCell(
  notification: NotificationFixture,
): HTMLElement {
  const { timeMs, replyId } = notification;
  const shownMs = replyId ? Math.floor(timeMs / 1000) * 1000 : timeMs;
  const cell = html(
    `<div data-testid="cellInnerDiv"><article role="article" data-testid="notification"><time datetime="${new Date(shownMs).toISOString()}"></time></article></div>`,
  );
  attachNotificationFiber(
    cell.firstElementChild as Element,
    notification,
    true,
  );
  return cell;
}

export interface StatusDetailOptions {
  /** 対象投稿の写真の枚数（-attachments は持たない） */
  photos?: number;
  /** 対象投稿の引用（写真つきの引用は写真のリンクを持つ） */
  quoted?: { user: string; id: string };
}

/**
 * 投稿詳細（/<user>/status/<id>）。header 要素は無く、対象投稿は role の無い article で data-href も無い。
 * 写真・引用は、本文と同じ並びの添付の入れ物（-attachments の ID は無い）の中に置く。
 */
export function buildStatusDetail(
  user: string,
  id: string,
  options: StatusDetailOptions = {},
): HTMLElement {
  const media: string[] = [];
  if (options.photos) {
    media.push(
      `<div class="block">${photoHtml(user, id, options.photos)}</div>`,
    );
  }
  if (options.quoted)
    media.push(quoteHtml(options.quoted.user, options.quoted.id));
  const attachments =
    media.length > 0 ? `<div class="attachments">${media.join("")}</div>` : "";
  const target = html(`<div class="contents"><div><article>
    <div><a href="/${user}"><span>${user}</span></a></div><span>対象投稿の本文</span>${attachments}
  </article></div></div>`);
  return buildAppFrame({
    leftColumn: true,
    noHeader: true,
    inlineComposer: true,
    contents: [target, buildPost({ id: `${id}9` })],
  });
}

// ---------------------------------------------------------------------------
// 新 DOM: メディアビューア・メディアタブ・ドック
// ---------------------------------------------------------------------------

/** メディアビューア（URL が /<user>/status/<id>/(photo|video)/N のときの div[role=dialog]）。 */
export function buildMediaViewer(kind: "photo" | "video"): HTMLElement {
  const media =
    kind === "video"
      ? `<div><div><video poster="${VIDEO_POSTER}" preload="none" playsinline></video>${pendingOverlayHtml()}</div></div>`
      : `<div><img src="https://pbs.twimg.com/media/key1?format=png&name=large" alt="画像"></div>`;
  return html(`<div role="dialog" aria-label="メディアビューアー" tabindex="-1">
    <div><div><div>${media}</div>
    <div><div role="group"><button aria-label="返信"></button></div></div>
    <div><button aria-label="閉じる"></button></div></div></div>
  </div>`);
}

/** プロフィールのメディアタブの項目（div[role=listitem] > div[role=link][aria-labelledby] > a）。 */
export function buildMediaTabItem(
  user: string,
  id: string,
  kind: "photo" | "video" = "photo",
): HTMLElement {
  const thumb =
    kind === "video"
      ? "https://pbs.twimg.com/amplify_video_thumb/2/img/b.jpg?format=jpg&name=medium"
      : "https://pbs.twimg.com/media/key2?format=jpg&name=medium";
  return html(`<div role="listitem"><div role="link" tabindex="0" aria-labelledby="mt${id}">
    <a aria-labelledby="mt${id}" href="/${user}/status/${id}/${kind}/1"><span id="mt${id}">メディア</span><div><img src="${thumb}"></div></a>
  </div></div>`);
}

/** DM・チャット・Grok のドック（body 直下の fixed の枠の中の button と div[role=region]）。 */
export function buildDock(): HTMLElement {
  return html(`<div style="position:fixed"><div>
    <div><button aria-expanded="false"></button><div role="region" style="display:none"><div class="dock-inner"></div></div></div>
  </div></div>`);
}

// ---------------------------------------------------------------------------
// 旧 DOM
// ---------------------------------------------------------------------------

export interface LegacyPostOptions {
  user?: string;
  id?: string;
  text?: string;
  reposter?: string;
  promoted?: boolean;
}

/** 旧 DOM の投稿（article[role=article]。time を持つ a で status ID を取る）。 */
export function buildLegacyPost(options: LegacyPostOptions = {}): HTMLElement {
  const user = options.user ?? "alice";
  const id = options.id ?? "1800000000000000001";
  const social = options.reposter
    ? `<div data-testid="socialContext"><a href="/${options.reposter}"><span>${options.reposter}さんがリポスト</span></a></div>`
    : "";
  const placement = options.promoted
    ? `<div data-testid="placementTracking"><span>プロモーション</span></div>`
    : "";
  return html(`<article role="article" tabindex="0" data-testid="tweet">
    ${social}
    <div><a href="/${user}/status/${id}"><time datetime="2026-01-01T00:00:00.000Z">1時間</time></a></div>
    <div data-testid="tweetText"><span>${options.text ?? "本文"}</span></div>
    ${placement}
  </article>`);
}

/** 旧 DOM のセル（cellInnerDiv。position:absolute と transform を持つ）。 */
export function buildLegacyCell(content: Element, index = 0): HTMLElement {
  const cell = html(
    `<div data-testid="cellInnerDiv" style="position:absolute; transform:translateY(${index * 200}px)"></div>`,
  );
  cell.appendChild(content);
  return cell;
}

/**
 * 旧 DOM のおすすめユーザーのセル。行の button[data-testid=UserCell] の中にフォローボタンが入る。
 * button の入れ子は innerHTML では崩れるので createElement で組み立てる。
 */
export function buildLegacyWhoToFollowCell(userId = "123"): {
  cell: HTMLElement;
  follow: HTMLButtonElement;
} {
  const row = document.createElement("button");
  row.type = "button";
  row.dataset.testid = "UserCell";
  const follow = document.createElement("button");
  follow.type = "button";
  follow.dataset.testid = `${userId}-follow`;
  follow.textContent = "フォロー";
  row.appendChild(follow);
  return { cell: buildLegacyCell(row), follow };
}

/** 旧 DOM のタブ列（div[role=tab] > div > span）。フォロー中は aria-expanded を持つ。 */
export function buildLegacyTabList(
  labels: string[],
  options: { selectedIndex?: number; followingIndex?: number } = {},
): HTMLElement {
  const selected = options.selectedIndex ?? 0;
  const tabs = labels
    .map((label, i) => {
      const expanded =
        i === options.followingIndex ? ' aria-expanded="false"' : "";
      return `<div role="tab" aria-selected="${i === selected}"${expanded}><div><span>${label}</span></div></div>`;
    })
    .join("");
  return html(`<div role="tablist">${tabs}</div>`);
}

/** 旧 DOM のホーム（header[role=banner]・primaryColumn・sidebarColumn・必要なら BottomBar）。 */
export function buildLegacyHome(
  options: { bottomBar?: boolean } = {},
): HTMLElement {
  const root = html(`<div id="react-root">
    <header role="banner"><nav role="navigation"><a role="link" href="/home" aria-label="ホーム"></a></nav></header>
    <main role="main"><div data-testid="primaryColumn"><div data-testid="primaryColumn-inner"></div></div><div data-testid="sidebarColumn"></div></main>
  </div>`);
  if (options.bottomBar) {
    root.appendChild(
      html(`<div data-testid="BottomBar"><div role="navigation"></div></div>`),
    );
  }
  return root;
}
