import type { AppTFunction } from "@/i18n/types";
import type { AutoReloadTiming } from "@/lib/autoReloadTiming";
import type { LanguageSetting } from "@/lib/language";
import type { MediaPreviewMaxSize } from "@/lib/mediaPreviewMaxSize";
import type { PopupWindowBoundsMode } from "@/lib/popupWindowBoundsMode";

export type PageType =
  | "home"
  | "notifications"
  | "search"
  | "list"
  | "custom"
  | "external"
  | "compose";
export type ColumnScale = "small" | "default" | "normal" | "large" | "xLarge";
export type UiScale = "auto" | "small" | "standard" | "large" | "xLarge";

export interface Account {
  id: string;
  label: string;
  dataDirectory: string;
  color: string;
  createdAt: string;
  xUserId?: string;
}

export interface ColumnSettings {
  autoReloadEnabled: boolean;
  autoReloadInterval: number; // 秒
  showCountdown: boolean;
  hideHeaderEnabled: boolean;
  hideTweetInputEnabled: boolean;
  showCustomMenu: boolean;
  scrollPosRestoreEnabled: boolean;
  customCSS: string;
  visibleLinks: string[];
  smallImageEnabled: boolean;
  smallImageWidth: string;
  blurImageEnabled: boolean;
  blurImageAmount: string;
  ngWords: string[];
  /** リポストを非表示にするユーザーID（@なし・1件1ID）。旧保存データには無いため読み出し側は `?? []` で扱う */
  repostHiddenUserIds: string[];
  whitelistEnabled: boolean;
  whitelistWords: string[];
  desktopNotifyEnabled?: boolean;
  /** 自動更新で新着が入った後、更新前の先頭（既読との境目）へ戻るボタンを表示する。対象は pageType === "home" のカラムのみ */
  returnToLastReadEnabled: boolean;
}

export interface Column {
  id: string;
  accountId: string;
  pageType: PageType;
  customUrl?: string;
  homeTabName?: string;
  searchQuery?: string;
  /** 検索カラム追加時に true を記録し、「最新」タブで開く。既存の保存済みカラムには存在しない */
  searchLiveTab?: boolean;
  listId?: string;
  width: number;
  order: number;
  label?: string;
  settings: ColumnSettings;
  gridRow: number;
  gridCol: number;
  heightMode: "auto" | "fixed";
  heightValue?: number;
  heightUnit?: "px" | "%";
}

export interface GlobalSettings {
  theme: "dark" | "light" | "system";
  customCSS: string;
  windowBounds: { x: number; y: number; width: number; height: number };
  defaultAccountId?: string;
  defaultAutoReloadEnabled: boolean;
  defaultAutoReloadInterval: number; // 秒
  defaultShowCountdown: boolean;
  defaultHideHeaderEnabled: boolean;
  defaultHideTweetInputEnabled: boolean;
  defaultShowCustomMenu: boolean;
  defaultScrollPosRestoreEnabled: boolean;
  defaultColumnCustomCSS: string;
  popupEscCloseEnabled: boolean;
  /** 投稿後も投稿ウィンドウを開いておくか（PC のみ。投稿ウィンドウのピン） */
  composeKeepOpen: boolean;
  videoAutoPlayStopEnabled: boolean;
  imagePopupEnabled: boolean;
  videoPopupEnabled: boolean;
  /** カーソル（PC）や長押し（Android）でメディアを拡大表示する */
  mediaPreviewEnabled: boolean;
  /** PC のホバーの拡大表示の最大サイズ（作業領域の幅・高さに対する上限）。Android の拡大表示とクリックで開くポップアップウィンドウの大きさには効かない */
  mediaPreviewMaxSize: MediaPreviewMaxSize;
  /** PC のホバーの拡大表示を、アプリが非アクティブ（他のアプリが前面）でも出す。既定は OFF。Android には効かない */
  mediaPreviewWhileInactive: boolean;
  /** 拡大表示の動画を音ありで再生する（PC・Android）。既定は ON。GIF は常に無音 */
  mediaPreviewSound: boolean;
  /** ポップアップ（メディア・リンク）を開くときの位置とサイズの決め方（PC のみ）。既定はメインウィンドウに合わせる（"fixed"） */
  popupWindowBoundsMode: PopupWindowBoundsMode;
  smallImageEnabled: boolean;
  smallImageWidth: string;
  blurImageEnabled: boolean;
  blurImageAmount: string;
  hideAdEnabled: boolean;
  hideGrokButtonEnabled: boolean;
  apiRateLimitMonitorEnabled: boolean;
  /** 自動更新のタイミング（揺らぎあり / 厳密）。全カラム共通 */
  autoReloadTiming: AutoReloadTiming;
  /** true のとき、アプリのどのウィンドウにもフォーカスが無い間は自動更新を見送る（PC のみ）。ON = 見送る */
  autoReloadSkipWhenInactive: boolean;
  /** true のとき、最小化中（Android はバックグラウンド中）は自動更新を見送る。ON = 見送る */
  autoReloadSkipWhenMinimized: boolean;
  /** true のとき、画面に一部も表示されていないカラムの自動更新を見送る。ON = 見送る */
  autoReloadSkipHiddenColumns: boolean;
  /** 画面外のカラムを休止してメモリを空けるか（Linux のみ。端末依存のためバックアップ対象外） */
  columnSuspendEnabled: boolean;
  /** 揺らぎありのとき、同じアカウントの自動更新を 60 秒あたり何回まで始めるか（1〜12） */
  autoReloadAccountMaxStarts: number;
  columnScale: ColumnScale;
  /** アプリ自身のUIの表示サイズ（auto は端末の設定に追従） */
  uiScale: UiScale;
  /** アプリの表示言語（auto は端末の言語に追従） */
  language: LanguageSetting;
  useXAppForCompose: boolean;
  mobileSwipeAreaEnabled: boolean;
  mobileSwipeAreaHeight: number;
  /** スワイプ切替バーの透過度（0-100、%単位） */
  mobileSwipeAreaOpacity: number;
  /** 広い画面（>=600px）で2カラム同時表示する（Android のみ・Profile API 対応端末のみ有効） */
  mobileTwoColumnEnabled: boolean;
  /** 複数カラム表示時の同時表示列数（2〜6、Android のみ。1列の最小幅に収まらない場合は自動で減る） */
  mobileColumnCount: number;
  presets: ColumnPreset[];
  ngWords: string[];
  /** リポストを非表示にするユーザーID（全カラム共通） */
  repostHiddenUserIds: string[];
  /** アカウント削除時にデータフォルダの削除へ失敗し、再実行対象として記録された保存先パス一覧 */
  pendingDataDirectoryDeletions: string[];
  /** Linux で動画のハードウェアデコード（VA-API）を使う（端末依存・バックアップ対象外） */
  hardwareVideoDecodeEnabled: boolean;
  /** H.264 デコーダ取得の案内を拒否済み（端末依存・バックアップ対象外） */
  h264DownloadPromptDismissed: boolean;
  /** Linux でネイティブ描画（Wayland）を使う（起動時に読む。端末依存・バックアップ対象外） */
  linuxNativeWaylandEnabled: boolean;
}

export interface ApiRateLimitBucket {
  bucketKey: string;
  limit: number;
  remaining: number;
  reset: number;
  updatedAt: number;
}

export interface ColumnPreset {
  id: string;
  name: string;
  columns: Column[];
}

export interface AppSettings {
  accounts: Account[];
  columns: Column[];
  globalSettings: GlobalSettings;
}

/**
 * load_settings IPC の戻り値。
 * 保存済み設定の解析に失敗した場合、Rust 側は元データを退避した上で
 * 既定値の settings を返し、loadFailed / backupPath で失敗を通知する。
 * Rust 側の対応定義: src-tauri/src/commands/settings.rs の LoadSettingsResult。
 */
export interface LoadSettingsResult {
  settings: AppSettings;
  loadFailed: boolean;
  backupPath: string | null;
}

/**
 * カラム設定のデフォルト値。
 *
 * NOTE: Rust 側にも同等のデフォルト値が定義されている。
 *   src-tauri/src/commands/settings.rs の ColumnSettings 構造体に付与された
 *   #[serde(default)] / #[serde(default = "default_xxx")] アトリビュートおよび
 *   default_* ヘルパー関数がそれにあたる。
 *
 * ここの値を変更するときは Rust 側の対応箇所も必ず合わせること。
 *
 * フィールド対応表:
 * | TS フィールド            | Rust フィールド             | デフォルト値 |
 * |-------------------------|-----------------------------|-------------|
 * | autoReloadEnabled       | auto_reload_enabled         | true        |
 * | autoReloadInterval      | auto_reload_interval        | 600         |
 * | showCountdown           | show_countdown              | true        |
 * | hideHeaderEnabled       | hide_header_enabled         | true        |
 * | hideTweetInputEnabled   | hide_tweet_input_enabled    | true        |
 * | showCustomMenu          | show_custom_menu            | false       |
 * | scrollPosRestoreEnabled | scroll_pos_restore_enabled  | true        |
 * | customCSS               | custom_css                  | ""          |
 * | visibleLinks            | visible_links               | []          |
 * | smallImageEnabled       | small_image_enabled         | false       |
 * | smallImageWidth         | small_image_width           | "50%"       |
 * | blurImageEnabled        | blur_image_enabled          | false       |
 * | blurImageAmount         | blur_image_amount           | "10px"      |
 * | whitelistEnabled        | whitelist_enabled           | false       |
 * | whitelistWords          | whitelist_words             | []          |
 * | desktopNotifyEnabled    | desktop_notify_enabled      | false       |
 * | returnToLastReadEnabled | return_to_last_read_enabled | false       |
 */
export const DEFAULT_COLUMN_SETTINGS: ColumnSettings = {
  autoReloadEnabled: true,
  autoReloadInterval: 600,
  showCountdown: true,
  hideHeaderEnabled: true,
  hideTweetInputEnabled: true,
  showCustomMenu: false,
  scrollPosRestoreEnabled: true,
  customCSS: "",
  visibleLinks: [],
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  ngWords: [],
  repostHiddenUserIds: [],
  whitelistEnabled: false,
  whitelistWords: [],
  desktopNotifyEnabled: false,
  returnToLastReadEnabled: false,
};

/**
 * グローバル設定のデフォルト値。
 *
 * NOTE: Rust 側（src-tauri/src/commands/settings.rs の GlobalSettingsData impl Default）と
 * 二重定義になっており、ドリフトは契約テストで検出する:
 * - fixture: contracts/default-settings.json
 * - TS 側テスト: src/types/defaults.contract.test.ts
 * - Rust 側テスト: settings.rs の default_settings_match_contract_fixture
 *
 * 値を変更したら両側を更新し、fixture を再生成すること。
 */
export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
  theme: "system",
  customCSS: "",
  windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
  defaultAutoReloadEnabled: true,
  defaultAutoReloadInterval: 600,
  defaultShowCountdown: true,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: true,
  defaultShowCustomMenu: false,
  defaultScrollPosRestoreEnabled: false,
  defaultColumnCustomCSS: "",
  popupEscCloseEnabled: true,
  composeKeepOpen: true,
  videoAutoPlayStopEnabled: true,
  imagePopupEnabled: true,
  videoPopupEnabled: true,
  mediaPreviewEnabled: false,
  mediaPreviewMaxSize: "large",
  mediaPreviewWhileInactive: false,
  mediaPreviewSound: true,
  popupWindowBoundsMode: "fixed",
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  hideAdEnabled: true,
  hideGrokButtonEnabled: false,
  apiRateLimitMonitorEnabled: true,
  autoReloadTiming: "jitter",
  autoReloadSkipWhenInactive: false,
  autoReloadSkipWhenMinimized: true,
  autoReloadSkipHiddenColumns: false,
  columnSuspendEnabled: false,
  autoReloadAccountMaxStarts: 4,
  columnScale: "default",
  uiScale: "auto",
  language: "auto",
  useXAppForCompose: false,
  mobileSwipeAreaEnabled: true,
  mobileSwipeAreaHeight: 28,
  mobileSwipeAreaOpacity: 50,
  mobileTwoColumnEnabled: true,
  mobileColumnCount: 2,
  presets: [],
  ngWords: [],
  repostHiddenUserIds: [],
  pendingDataDirectoryDeletions: [],
  hardwareVideoDecodeEnabled: true,
  h264DownloadPromptDismissed: false,
  linuxNativeWaylandEnabled: false,
};

export const COLUMN_LABEL_MAX_LENGTH = 30;

interface GetPageTypeLabelInput {
  pageType: PageType;
  homeTabName?: string;
  searchQuery?: string;
  customUrl?: string;
}

export function normalizeColumnLabel(input: string): string | undefined {
  const trimmed = input.trim();
  return trimmed ? trimmed : undefined;
}

export function getPageTypeLabel(
  input: GetPageTypeLabelInput,
  t: AppTFunction,
): string {
  switch (input.pageType) {
    case "home":
      return input.homeTabName ?? t("columns:pageType.home");
    case "notifications":
      return t("columns:pageType.notifications");
    case "search":
      return input.searchQuery
        ? t("columns:pageType.searchWithQuery", { query: input.searchQuery })
        : t("columns:pageType.search");
    case "list":
      return t("columns:pageType.list");
    case "custom":
      return t("columns:pageType.custom");
    case "external":
      if (!input.customUrl) return t("columns:pageType.external");
      try {
        return t("columns:pageType.externalWithHost", {
          host: new URL(input.customUrl).hostname,
        });
      } catch {
        return t("columns:pageType.external");
      }
    case "compose":
      return t("columns:pageType.compose");
  }
}

export function getColumnLabel(column: Column, t: AppTFunction): string {
  return column.label || getPageTypeLabel(column, t);
}

/** 拡張機能の検出元ブラウザ */
export type ExtensionBrowser = "chrome" | "edge";

/** 拡張機能の取得元（フォルダ指定 / Chrome・Edge から検出） */
type ExtensionSource =
  | { kind: "folder"; path: string }
  | {
      kind: "chrome";
      chromeId: string;
      profile: string;
      /** 旧データ互換のため省略可。未指定は chrome とみなす */
      browser?: ExtensionBrowser;
    };

/** 登録済みの拡張機能 */
export interface ExtensionEntry {
  id: string;
  name: string;
  source: ExtensionSource;
  enabled: boolean;
  hasPopup: boolean;
  hasOptions: boolean;
  /** 取得元（Chrome 側など）が見つからない */
  missing: boolean;
}

/** Chrome / Edge から検出した拡張機能の候補 */
interface DetectedExtension {
  chromeId: string;
  profile: string;
  browser: ExtensionBrowser;
  name: string;
  path: string;
  hasPopup: boolean;
  hasOptions: boolean;
  /** すでに追加済み */
  added: boolean;
}

export interface DetectResult {
  browserFound: boolean;
  items: DetectedExtension[];
}
