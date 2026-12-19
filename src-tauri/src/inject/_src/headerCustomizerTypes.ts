export interface NavLink {
  href: string;
  ariaLabel: string;
  svgContent: string;
  // 表示用の名前。ariaLabel は X の DOM の aria-label と照合する値なので翻訳せず、
  // 表示名は label（既定リンクは labelKey を現在の表示言語に翻訳した値）を使う。
  label: string;
  // 既定リンクの label を引く i18n キー（X の DOM から抽出したリンクには無い）。
  labelKey?: string;
}

// 画面文言は共有ハブ window.__mcxI18n（i18n.ts）経由で取得する。ハブ未ロード時はキー文字列を返す。
function navLabel(key: string): string {
  return window.__mcxI18n?.t(key) ?? key;
}

export const NAV_VISIBLE_KEY = "multi-column-x-nav-visible";
export const TWEET_INPUT_HIDE_STYLE_ID =
  "multi-column-x-tweet-input-hide-style";
export const HEADER_HIDE_STYLE_ID = "multi-column-x-header-hide-style";
// 新 DOM で隠す対象に付ける印（useHeaderCustomizer が DOM の変化ごとに差分で付け外しする）。
export const HIDE_HEADER_ATTR = "data-mcx-hide-header";
export const HIDE_TWEET_INPUT_ATTR = "data-mcx-hide-tweet-input";
export const BOTTOM_BAR_NAVIGATION_SELECTOR =
  '[data-testid="BottomBar"] [role="navigation"]';

export const CLOSE_ICON_PATH =
  "M10.59 12L4.54 5.96l1.42-1.42L12 10.59l6.04-6.05 1.42 1.42L13.41 12l6.05 6.04-1.42 1.42L12 13.41l-6.04 6.05-1.42-1.42L10.59 12z";

export const COMPOSE_ICON_PATH =
  "M23 3c-6.62-.1-10.38 2.421-13.05 6.03C7.29 12.61 6 17.331 6 22h2c0-1.007.07-2.012.19-3H12c4.1 0 7.48-3.082 7.94-7.054C22.79 10.147 23.17 6.359 23 3zm-7 8h-1.5v2H16c.63-.016 1.2-.08 1.72-.188C16.95 15.24 14.68 17 12 17H8.55c.57-2.512 1.57-4.851 3-6.78 2.16-2.912 5.29-4.911 9.45-5.187C20.95 8.079 19.9 11 16 11zM4 9V6H1V4h3V1h2v3h3v2H6v3H4z";

export const DEFAULT_NAV_LINKS: Record<string, NavLink> = {
  ホーム: {
    href: "/home",
    ariaLabel: "ホーム",
    labelKey: "header.link.home",
    get label(): string {
      return navLabel("header.link.home");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M21.591 7.146L12.52 1.157c-.316-.21-.724-.21-1.04 0l-9.071 5.99c-.26.173-.409.456-.409.757v13.183c0 .502.418.913.929.913h6.638c.511 0 .929-.41.929-.913v-7.075h3.008v7.075c0 .502.418.913.929.913h6.639c.51 0 .928-.41.928-.913V7.904c0-.301-.158-.584-.408-.758zM20 20l-4.5.01.011-7.097c0-.502-.418-.913-.928-.913H9.44c-.511 0-.929.41-.929.913L8.5 20H4V8.773l8.011-5.342L20 8.764z"></path></g></svg>`,
  },
  調べたいものを検索: {
    href: "/explore",
    ariaLabel: "調べたいものを検索",
    labelKey: "header.link.search",
    get label(): string {
      return navLabel("header.link.search");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M10.25 3.75c-3.59 0-6.5 2.91-6.5 6.5s2.91 6.5 6.5 6.5c1.795 0 3.419-.726 4.596-1.904 1.178-1.177 1.904-2.801 1.904-4.596 0-3.59-2.91-6.5-6.5-6.5zm-8.5 6.5c0-4.694 3.806-8.5 8.5-8.5s8.5 3.806 8.5 8.5c0 1.986-.682 3.815-1.824 5.262l4.781 4.781-1.414 1.414-4.781-4.781c-1.447 1.142-3.276 1.824-5.262 1.824-4.694 0-8.5-3.806-8.5-8.5z"></path></g></svg>`,
  },
  通知: {
    href: "/notifications",
    ariaLabel: "通知",
    labelKey: "header.link.notifications",
    get label(): string {
      return navLabel("header.link.notifications");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M19.993 9.042C19.48 5.017 16.054 2 11.996 2s-7.49 3.021-7.999 7.051L2.866 18H7.1c.463 2.282 2.481 4 4.9 4s4.437-1.718 4.9-4h4.236l-1.143-8.958zM12 20c-1.306 0-2.417-.835-2.829-2h5.658c-.412 1.165-1.523 2-2.829 2zm-6.866-4l.847-6.698C6.364 6.272 8.941 4 11.996 4s5.627 2.268 6.013 5.295L18.864 16H5.134z"></path></g></svg>`,
  },
  ダイレクトメッセージ: {
    href: "/messages",
    ariaLabel: "ダイレクトメッセージ",
    labelKey: "header.link.messages",
    get label(): string {
      return navLabel("header.link.messages");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M1.998 5.5c0-1.381 1.119-2.5 2.5-2.5h15c1.381 0 2.5 1.119 2.5 2.5v13c0 1.381-1.119 2.5-2.5 2.5h-15c-1.381 0-2.5-1.119-2.5-2.5v-13zm2.5-.5c-.276 0-.5.224-.5.5v2.764l8 3.638 8-3.636V5.5c0-.276-.224-.5-.5-.5h-15zm15.5 5.463l-8 3.636-8-3.638V18.5c0 .276.224.5.5.5h15c.276 0 .5-.224.5-.5v-8.037z"></path></g></svg>`,
  },
  チャット: {
    href: "/i/chat",
    ariaLabel: "チャット",
    labelKey: "header.link.chat",
    get label(): string {
      return navLabel("header.link.chat");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M1.998 5.5c0-1.381 1.119-2.5 2.5-2.5h15c1.381 0 2.5 1.119 2.5 2.5v13c0 1.381-1.119 2.5-2.5 2.5h-15c-1.381 0-2.5-1.119-2.5-2.5v-13zm2.5-.5c-.276 0-.5.224-.5.5v2.764l8 3.638 8-3.636V5.5c0-.276-.224-.5-.5-.5h-15zm15.5 5.463l-8 3.636-8-3.638V18.5c0 .276.224.5.5.5h15c.276 0 .5-.224.5-.5v-8.037z"></path></g></svg>`,
  },
  Grok: {
    href: "/i/grok",
    ariaLabel: "Grok",
    label: "Grok",
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M18 4.1H6c-1.05 0-1.9.85-1.9 1.9v12c0 1.05.85 1.9 1.9 1.9h12c1.05 0 1.9-.85 1.9-1.9V6c0-1.05-.85-1.9-1.9-1.9zM6 2h12c2.21 0 4 1.79 4 4v12c0 2.21-1.79 4-4 4H6c-2.21 0-4-1.79-4-4V6c0-2.21 1.79-4 4-4z"></path><path d="M6.68 17.8l8.108-11.58h2.532L9.21 17.8z"></path></g></svg>`,
  },
  リスト: {
    href: "/i/lists",
    ariaLabel: "リスト",
    labelKey: "header.link.lists",
    get label(): string {
      return navLabel("header.link.lists");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M3 4.5C3 3.12 4.12 2 5.5 2h13C19.88 2 21 3.12 21 4.5v15c0 1.38-1.12 2.5-2.5 2.5h-13C4.12 22 3 20.88 3 19.5v-15zM5.5 4c-.28 0-.5.22-.5.5v15c0 .28.22.5.5.5h13c.28 0 .5-.22.5-.5v-15c0-.28-.22-.5-.5-.5h-13zM16 10H8V8h8v2zm-8 2h8v2H8v-2z"></path></g></svg>`,
  },
  ブックマーク: {
    href: "/i/bookmarks",
    ariaLabel: "ブックマーク",
    labelKey: "header.link.bookmarks",
    get label(): string {
      return navLabel("header.link.bookmarks");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M4 4.5C4 3.12 5.119 2 6.5 2h11C18.881 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5zM6.5 4c-.276 0-.5.22-.5.5v14.56l6-4.29 6 4.29V4.5c0-.28-.224-.5-.5-.5h-11z"></path></g></svg>`,
  },
  コミュニティ: {
    href: "/i/communities",
    ariaLabel: "コミュニティ",
    labelKey: "header.link.communities",
    get label(): string {
      return navLabel("header.link.communities");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M7.501 19.917L7.471 21H.472l.029-1.027c.184-6.618 3.736-8.977 7-8.977.963 0 1.95.212 2.87.672-.444.478-.851 1.03-1.212 1.656-.507-.204-1.054-.329-1.658-.329-2.767 0-4.57 2.223-4.938 6.004H7.56c-.023.302-.05.599-.059.917zm15.998.056L23.528 21h-7.026l.028-1.027c.184-6.618 3.736-8.977 7-8.977s6.816 2.358 7 8.977zM21.437 19c-.367-3.781-2.17-6.004-4.938-6.004s-4.57 2.223-4.938 6.004h9.875zm-4.938-9c-.799 0-1.527-.279-2.116-.73-.836-.64-1.384-1.638-1.384-2.77 0-1.93 1.567-3.5 3.5-3.5s3.5 1.57 3.5 3.5c0 1.132-.548 2.13-1.384 2.77-.589.451-1.317.73-2.116.73zm-1.5-3.5c0 .827.673 1.5 1.5 1.5s1.5-.673 1.5-1.5-.673-1.5-1.5-1.5-1.5.673-1.5 1.5zM7.5 3C9.433 3 11 4.57 11 6.5S9.433 10 7.5 10 4 8.43 4 6.5 5.567 3 7.5 3zm0 2C6.673 5 6 5.673 6 6.5S6.673 8 7.5 8 9 7.327 9 6.5 8.327 5 7.5 5z"></path></g></svg>`,
  },
  プレミアム: {
    href: "/i/premium_sign_up",
    ariaLabel: "プレミアム",
    labelKey: "header.link.premium",
    get label(): string {
      return navLabel("header.link.premium");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path></g></svg>`,
  },
  プロフィール: {
    href: "/profile",
    ariaLabel: "プロフィール",
    labelKey: "header.link.profile",
    get label(): string {
      return navLabel("header.link.profile");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M5.651 19h12.698c-.337-1.8-1.023-3.21-1.945-4.19C15.318 13.65 13.838 13 12 13s-3.317.65-4.404 1.81c-.922.98-1.608 2.39-1.945 4.19zm.486-5.56C7.627 11.85 9.648 11 12 11s4.373.85 5.863 2.44c1.477 1.58 2.366 3.8 2.632 6.46l.11 1.1H3.395l.11-1.1c.266-2.66 1.155-4.88 2.632-6.46zM12 4c-1.105 0-2 .9-2 2s.895 2 2 2 2-.9 2-2-.895-2-2-2zM8 6c0-2.21 1.791-4 4-4s4 1.79 4 4-1.791 4-4 4-4-1.79-4-4z"></path></g></svg>`,
  },
  ポストする: {
    href: "/compose/post",
    ariaLabel: "ポストする",
    labelKey: "header.link.compose",
    get label(): string {
      return navLabel("header.link.compose");
    },
    svgContent: `<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M23 3c-6.62-.1-10.38 2.421-13.05 6.03C7.29 12.61 6 17.331 6 22h2c0-1.007.07-2.012.19-3H12c4.1 0 7.48-3.082 7.94-7.054C22.79 10.147 23.17 6.359 23 3zm-7 8h-1.5v2H16c.63-.016 1.2-.08 1.72-.188C16.95 15.24 14.68 17 12 17H8.55c.57-2.512 1.57-4.851 3-6.78 2.16-2.912 5.29-4.911 9.45-5.187C20.95 8.079 19.9 11 16 11zM4 9V6H1V4h3V1h2v3h3v2H6v3H4z"></path></g></svg>`,
  },
};

const MESSAGES_HREF = "/messages";
const CHAT_HREF = "/i/chat";

/**
 * 同じリンクを指す別名（旧「ダイレクトメッセージ」と新「チャット」）を 1 つの名前にそろえる。
 * 既定リンクの href で対応づけるので、ここに画面文言は書かない。
 */
export function canonicalLinkLabel(label: string): string {
  if (DEFAULT_NAV_LINKS[label]?.href !== CHAT_HREF) return label;
  return (
    Object.keys(DEFAULT_NAV_LINKS).find(
      (key) => DEFAULT_NAV_LINKS[key].href === MESSAGES_HREF,
    ) ?? label
  );
}

/** 投稿ボタンの既定リンク（visibleLinks が空のとき、新しいナビには無いので補う）。 */
export function defaultComposeLink(): NavLink | undefined {
  return Object.values(DEFAULT_NAV_LINKS).find(
    (link) => link.href === "/compose/post",
  );
}
