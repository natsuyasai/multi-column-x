import { normalizeAutoReloadAccountMaxStarts } from "@/lib/autoReloadScheduler";
import {
  normalizeAutoReloadTiming,
  type AutoReloadTiming,
} from "@/lib/autoReloadTiming";
import { clampMobileColumnCount } from "@/lib/gridLayout";
import { normalizeLanguageSetting, type LanguageSetting } from "@/lib/language";
import {
  normalizeMediaPreviewMaxSize,
  type MediaPreviewMaxSize,
} from "@/lib/mediaPreviewMaxSize";
import {
  normalizePopupWindowBoundsMode,
  type PopupWindowBoundsMode,
} from "@/lib/popupWindowBoundsMode";
import type {
  ColumnScale,
  ColumnSettings,
  GlobalSettings,
  UiScale,
} from "../../types";
import {
  SWIPE_AREA_HEIGHT_RANGE,
  toAutoReloadInterval,
  toIntegerInRange,
} from "./numericRanges";

/**
 * AppSettingsPanel の「一般」タブが編集する設定項目のドラフト state。
 *
 * GlobalSettings のフォーム編集対象フィールドの部分集合 + フォーム固有の
 * 表現（テキストエリア文字列・入力中の文字列など）をまとめたもの。
 * 22 個の独立した useState を単一オブジェクト state に一本化するための型。
 */
export interface SettingsDraft {
  theme: GlobalSettings["theme"];
  defaultAutoReloadEnabled: boolean;
  defaultAutoReloadInterval: number;
  defaultShowCountdown: boolean;
  defaultHideHeaderEnabled: boolean;
  defaultHideTweetInputEnabled: boolean;
  defaultShowCustomMenu: boolean;
  defaultScrollPosRestoreEnabled: boolean;
  defaultColumnCustomCSS: string;
  popupEscCloseEnabled: boolean;
  composeKeepOpen: boolean;
  videoAutoPlayStopEnabled: boolean;
  hardwareVideoDecodeEnabled: boolean;
  linuxNativeWaylandEnabled: boolean;
  imagePopupEnabled: boolean;
  videoPopupEnabled: boolean;
  mediaPreviewEnabled: boolean;
  mediaPreviewMaxSize: MediaPreviewMaxSize;
  mediaPreviewWhileInactive: boolean;
  mediaPreviewSound: boolean;
  popupWindowBoundsMode: PopupWindowBoundsMode;
  smallImageEnabled: boolean;
  smallImageWidth: string;
  blurImageEnabled: boolean;
  blurImageAmount: string;
  hideAdEnabled: boolean;
  hideGrokButtonEnabled: boolean;
  apiRateLimitMonitorEnabled: boolean;
  autoReloadTiming: AutoReloadTiming;
  autoReloadSkipWhenInactive: boolean;
  autoReloadSkipWhenMinimized: boolean;
  autoReloadSkipHiddenColumns: boolean;
  autoReloadAccountMaxStarts: number;
  columnSuspendEnabled: boolean;
  columnScale: ColumnScale;
  uiScale: UiScale;
  language: LanguageSetting;
  useXAppForCompose: boolean;
  mobileSwipeAreaEnabled: boolean;
  /** number入力欄への入力中文字列をそのまま保持するため string で持つ */
  mobileSwipeAreaHeight: string;
  /** range inputのドラッグ操作のみで確定するため文字列保持は不要 */
  mobileSwipeAreaOpacity: number;
  mobileTwoColumnEnabled: boolean;
  /** select の選択肢（2〜6）から選ぶため number で持つ */
  mobileColumnCount: number;
  /** textarea への入力中文字列をそのまま保持するため string で持つ */
  globalNgWordsText: string;
  /** textarea への入力中文字列（1行1ユーザーID）をそのまま保持するため string で持つ */
  globalRepostHiddenUserIdsText: string;
  /** 「表示サイズ」欄の変更を有効化するチェックボックスの状態（GlobalSettingsには保存しないフォーム専用フラグ） */
  columnScaleOverrideEnabled: boolean;
  uiScaleOverrideEnabled: boolean;
  /** 「テーマ」欄の変更を有効化するチェックボックスの状態（同上） */
  themeOverrideEnabled: boolean;
}

/** ドラフトの単一フィールドを更新するヘルパーの型（子セクションへ props で渡す） */
export type SetSettingsDraft = <K extends keyof SettingsDraft>(
  key: K,
  value: SettingsDraft[K],
) => void;

/**
 * GlobalSettings からフォームドラフトの初期値を組み立てる。
 */
export function createSettingsDraft(settings: GlobalSettings): SettingsDraft {
  return {
    theme: settings.theme ?? "dark",
    defaultAutoReloadEnabled: settings.defaultAutoReloadEnabled,
    defaultAutoReloadInterval: settings.defaultAutoReloadInterval,
    defaultShowCountdown: settings.defaultShowCountdown,
    defaultHideHeaderEnabled: settings.defaultHideHeaderEnabled,
    defaultHideTweetInputEnabled: settings.defaultHideTweetInputEnabled,
    defaultShowCustomMenu: settings.defaultShowCustomMenu,
    defaultScrollPosRestoreEnabled: settings.defaultScrollPosRestoreEnabled,
    defaultColumnCustomCSS: settings.defaultColumnCustomCSS,
    popupEscCloseEnabled: settings.popupEscCloseEnabled,
    composeKeepOpen: settings.composeKeepOpen,
    videoAutoPlayStopEnabled: settings.videoAutoPlayStopEnabled,
    hardwareVideoDecodeEnabled: settings.hardwareVideoDecodeEnabled,
    linuxNativeWaylandEnabled: settings.linuxNativeWaylandEnabled,
    imagePopupEnabled: settings.imagePopupEnabled,
    videoPopupEnabled: settings.videoPopupEnabled,
    mediaPreviewEnabled: settings.mediaPreviewEnabled ?? false,
    mediaPreviewMaxSize: normalizeMediaPreviewMaxSize(
      settings.mediaPreviewMaxSize,
    ),
    mediaPreviewWhileInactive: settings.mediaPreviewWhileInactive ?? false,
    mediaPreviewSound: settings.mediaPreviewSound ?? true,
    popupWindowBoundsMode: normalizePopupWindowBoundsMode(
      settings.popupWindowBoundsMode,
    ),
    smallImageEnabled: settings.smallImageEnabled,
    smallImageWidth: settings.smallImageWidth,
    blurImageEnabled: settings.blurImageEnabled,
    blurImageAmount: settings.blurImageAmount,
    hideAdEnabled: settings.hideAdEnabled,
    hideGrokButtonEnabled: settings.hideGrokButtonEnabled ?? false,
    apiRateLimitMonitorEnabled: settings.apiRateLimitMonitorEnabled ?? true,
    autoReloadTiming: normalizeAutoReloadTiming(settings.autoReloadTiming),
    autoReloadSkipWhenInactive: settings.autoReloadSkipWhenInactive ?? false,
    autoReloadSkipWhenMinimized: settings.autoReloadSkipWhenMinimized ?? true,
    autoReloadSkipHiddenColumns: settings.autoReloadSkipHiddenColumns ?? false,
    autoReloadAccountMaxStarts: normalizeAutoReloadAccountMaxStarts(
      settings.autoReloadAccountMaxStarts,
    ),
    columnSuspendEnabled: settings.columnSuspendEnabled ?? false,
    columnScale: settings.columnScale ?? "default",
    uiScale: settings.uiScale ?? "auto",
    language: normalizeLanguageSetting(settings.language),
    useXAppForCompose: settings.useXAppForCompose ?? false,
    mobileSwipeAreaEnabled: settings.mobileSwipeAreaEnabled,
    mobileSwipeAreaHeight: String(settings.mobileSwipeAreaHeight),
    mobileSwipeAreaOpacity: settings.mobileSwipeAreaOpacity ?? 50,
    mobileTwoColumnEnabled: settings.mobileTwoColumnEnabled,
    mobileColumnCount: clampMobileColumnCount(settings.mobileColumnCount ?? 2),
    globalNgWordsText: (settings.ngWords ?? []).join("\n"),
    globalRepostHiddenUserIdsText: (settings.repostHiddenUserIds ?? []).join(
      "\n",
    ),
    columnScaleOverrideEnabled: false,
    uiScaleOverrideEnabled: false,
    themeOverrideEnabled: false,
  };
}

// 入力中の自由編集を許すため、確定時（適用・blur）にのみ有効範囲へ補正する。
export function clampSwipeAreaHeight(value: string): number {
  return toIntegerInRange(Number(value), SWIPE_AREA_HEIGHT_RANGE);
}

/**
 * フォームドラフトと検証済みのNGワード・リポスト非表示ユーザーID一覧から、
 * 「一般」タブ適用時に onApply へ渡す GlobalSettings のパッチを組み立てる。
 */
export function toGlobalSettingsPatch(
  draft: SettingsDraft,
  lists: { ngWords: string[]; repostHiddenUserIds: string[] },
): Partial<GlobalSettings> {
  const patch: Partial<GlobalSettings> = {
    defaultAutoReloadEnabled: draft.defaultAutoReloadEnabled,
    defaultAutoReloadInterval: toAutoReloadInterval(
      draft.defaultAutoReloadInterval,
    ),
    defaultShowCountdown: draft.defaultShowCountdown,
    defaultHideHeaderEnabled: draft.defaultHideHeaderEnabled,
    defaultHideTweetInputEnabled: draft.defaultHideTweetInputEnabled,
    defaultShowCustomMenu: draft.defaultShowCustomMenu,
    defaultScrollPosRestoreEnabled: draft.defaultScrollPosRestoreEnabled,
    defaultColumnCustomCSS: draft.defaultColumnCustomCSS,
    popupEscCloseEnabled: draft.popupEscCloseEnabled,
    composeKeepOpen: draft.composeKeepOpen,
    videoAutoPlayStopEnabled: draft.videoAutoPlayStopEnabled,
    hardwareVideoDecodeEnabled: draft.hardwareVideoDecodeEnabled,
    linuxNativeWaylandEnabled: draft.linuxNativeWaylandEnabled,
    imagePopupEnabled: draft.imagePopupEnabled,
    videoPopupEnabled: draft.videoPopupEnabled,
    mediaPreviewEnabled: draft.mediaPreviewEnabled,
    mediaPreviewMaxSize: draft.mediaPreviewMaxSize,
    mediaPreviewWhileInactive: draft.mediaPreviewWhileInactive,
    mediaPreviewSound: draft.mediaPreviewSound,
    popupWindowBoundsMode: draft.popupWindowBoundsMode,
    smallImageEnabled: draft.smallImageEnabled,
    smallImageWidth: draft.smallImageWidth,
    blurImageEnabled: draft.blurImageEnabled,
    blurImageAmount: draft.blurImageAmount,
    hideAdEnabled: draft.hideAdEnabled,
    hideGrokButtonEnabled: draft.hideGrokButtonEnabled,
    apiRateLimitMonitorEnabled: draft.apiRateLimitMonitorEnabled,
    autoReloadTiming: draft.autoReloadTiming,
    autoReloadSkipWhenInactive: draft.autoReloadSkipWhenInactive,
    autoReloadSkipWhenMinimized: draft.autoReloadSkipWhenMinimized,
    autoReloadSkipHiddenColumns: draft.autoReloadSkipHiddenColumns,
    autoReloadAccountMaxStarts: normalizeAutoReloadAccountMaxStarts(
      draft.autoReloadAccountMaxStarts,
    ),
    columnSuspendEnabled: draft.columnSuspendEnabled,
    language: draft.language,
    useXAppForCompose: draft.useXAppForCompose,
    mobileSwipeAreaEnabled: draft.mobileSwipeAreaEnabled,
    mobileSwipeAreaHeight: clampSwipeAreaHeight(draft.mobileSwipeAreaHeight),
    mobileSwipeAreaOpacity: draft.mobileSwipeAreaOpacity,
    mobileTwoColumnEnabled: draft.mobileTwoColumnEnabled,
    mobileColumnCount: clampMobileColumnCount(draft.mobileColumnCount),
    ngWords: lists.ngWords,
    repostHiddenUserIds: lists.repostHiddenUserIds,
  };
  if (draft.columnScaleOverrideEnabled) {
    patch.columnScale = draft.columnScale;
  }
  if (draft.uiScaleOverrideEnabled) {
    patch.uiScale = draft.uiScale;
  }
  if (draft.themeOverrideEnabled) {
    patch.theme = draft.theme;
  }
  return patch;
}

/** `onApplyColumnDefaults` に渡す既存カラムへ一括適用するパッチの型 */
export type ColumnDefaultsPatch = Omit<
  ColumnSettings,
  | "visibleLinks"
  | "ngWords"
  | "repostHiddenUserIds"
  | "whitelistEnabled"
  | "whitelistWords"
  | "returnToLastReadEnabled"
>;

/**
 * フォームドラフトから、「既存の全カラムに適用」時に onApplyColumnDefaults へ
 * 渡すカラムデフォルトのパッチを組み立てる。
 */
export function toColumnDefaults(draft: SettingsDraft): ColumnDefaultsPatch {
  return {
    autoReloadEnabled: draft.defaultAutoReloadEnabled,
    autoReloadInterval: toAutoReloadInterval(draft.defaultAutoReloadInterval),
    showCountdown: draft.defaultShowCountdown,
    hideHeaderEnabled: draft.defaultHideHeaderEnabled,
    hideTweetInputEnabled: draft.defaultHideTweetInputEnabled,
    showCustomMenu: draft.defaultShowCustomMenu,
    scrollPosRestoreEnabled: draft.defaultScrollPosRestoreEnabled,
    customCSS: draft.defaultColumnCustomCSS,
    smallImageEnabled: draft.smallImageEnabled,
    smallImageWidth: draft.smallImageWidth,
    blurImageEnabled: draft.blurImageEnabled,
    blurImageAmount: draft.blurImageAmount,
  };
}
