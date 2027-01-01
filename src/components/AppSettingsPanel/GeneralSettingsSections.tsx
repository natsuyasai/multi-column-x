import React from "react";
import { Trans, useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import {
  MOBILE_COLUMN_COUNT_MAX,
  MOBILE_COLUMN_COUNT_MIN,
} from "@/lib/gridLayout";
import {
  MEDIA_PREVIEW_MAX_SIZES,
  MEDIA_PREVIEW_MAX_SIZE_PERCENT,
} from "@/lib/mediaPreviewMaxSize";
import { POPUP_WINDOW_BOUNDS_MODES } from "@/lib/popupWindowBoundsMode";
import { HelpPopover } from "../HelpPopover/HelpPopover";
import styles from "./AppSettingsPanel.module.scss";
import { NotificationGuideSection } from "./NotificationGuideSection";
import {
  clampSwipeAreaHeight,
  type SettingsDraft,
  type SetSettingsDraft,
} from "./settingsDraft";
import type { VideoNotificationGuide } from "./useVideoNotificationGuide";

const MOBILE_COLUMN_COUNT_OPTIONS = Array.from(
  { length: MOBILE_COLUMN_COUNT_MAX - MOBILE_COLUMN_COUNT_MIN + 1 },
  (_, i) => MOBILE_COLUMN_COUNT_MIN + i,
);

interface SectionProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
}

type BooleanDraftKey = {
  [K in keyof SettingsDraft]: SettingsDraft[K] extends boolean ? K : never;
}[keyof SettingsDraft];

interface DraftCheckboxProps extends SectionProps {
  field: BooleanDraftKey;
  disabled?: boolean;
  children: React.ReactNode;
}

/** ドラフトの真偽値フィールドに紐づく「チェックボックス + ラベル文言」 */
const DraftCheckbox: React.FC<DraftCheckboxProps> = ({
  draft,
  set,
  field,
  disabled,
  children,
}) => (
  <label className={styles.checkLabel}>
    <input
      type="checkbox"
      checked={draft[field]}
      disabled={disabled}
      onChange={(e) => set(field, e.target.checked)}
    />
    {children}
  </label>
);

interface DesktopAwareSectionProps extends SectionProps {
  isMobile: boolean;
  /** ネイティブ描画（Linux の Wayland）で動いているか。制限の注記と表示の基準を切り替える */
  nativeWaylandActive: boolean;
}

interface FilterSettingsSectionsProps extends SectionProps {
  ngWordsError?: string | null;
  repostHiddenUserIdsError?: string | null;
}

/**
 * ポップアップウィンドウ設定セクション。
 * Esc で閉じる・投稿後も開いておく・位置とサイズ（メインウィンドウに合わせる / 前回の位置とサイズを復元）は PC のみ表示する
 */
export const PopupSettingsSection: React.FC<DesktopAwareSectionProps> = ({
  draft,
  set,
  isMobile,
  nativeWaylandActive,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.popup.title")}
      </h3>
      {!isMobile && (
        <>
          <DraftCheckbox draft={draft} set={set} field="popupEscCloseEnabled">
            {t("settings:general.popup.escClose")}
          </DraftCheckbox>
          <DraftCheckbox draft={draft} set={set} field="composeKeepOpen">
            {t("settings:general.popup.composeKeepOpen")}
          </DraftCheckbox>
          <div className={styles.scaleRow}>
            <span className={styles.scaleLabel}>
              {t("settings:general.popup.boundsMode.label")}
            </span>
            <div
              className={styles.scaleOptions}
              role="group"
              aria-label={t("settings:general.popup.boundsMode.label")}
            >
              {POPUP_WINDOW_BOUNDS_MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`${styles.scaleBtn} ${draft.popupWindowBoundsMode === value ? styles.scaleBtnActive : ""}`}
                  aria-pressed={draft.popupWindowBoundsMode === value}
                  onClick={() => set("popupWindowBoundsMode", value)}
                >
                  {t(`settings:general.popup.boundsMode.options.${value}`)}
                </button>
              ))}
            </div>
          </div>
          <p className={styles.hint}>
            {t("settings:general.popup.boundsMode.hint")}
          </p>
          {nativeWaylandActive && (
            <p className={styles.hint}>
              {t("settings:general.popup.boundsMode.nativeWaylandNote")}
            </p>
          )}
        </>
      )}
      <DraftCheckbox draft={draft} set={set} field="imagePopupEnabled">
        {t("settings:general.popup.image")}
      </DraftCheckbox>
      <DraftCheckbox draft={draft} set={set} field="videoPopupEnabled">
        {t("settings:general.popup.video")}
      </DraftCheckbox>
      {isMobile && (
        <p className={styles.hint}>{t("settings:general.popup.mobileNote")}</p>
      )}
    </section>
  );
};

/**
 * メディアの拡大表示の設定セクション。
 * 親の「拡大表示を有効にする」に従う子の設定（音・最大サイズ・非アクティブ）は字下げしてまとめる。
 * 音は PC・Android の両方で出し、拡大表示が無効の間は無効表示にする（値は保持）。
 * 最大サイズは PC のホバーの拡大表示にだけ効くため、PC かつ拡大表示が有効（保存前の下書き）のときだけ出す。
 * 「非アクティブでも拡大表示する」も PC のみで、拡大表示が無効の間は無効表示にする
 */
export const MediaPreviewSettingsSection: React.FC<
  DesktopAwareSectionProps
> = ({ draft, set, isMobile, nativeWaylandActive }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.mediaPreview.title")}
      </h3>
      <DraftCheckbox draft={draft} set={set} field="mediaPreviewEnabled">
        {t("settings:general.mediaPreview.enable")}
      </DraftCheckbox>
      <p className={styles.hint}>{t("settings:general.mediaPreview.hint")}</p>
      {nativeWaylandActive && (
        <p className={styles.hint}>
          {t("settings:general.mediaPreview.nativeWaylandNote")}
        </p>
      )}
      <div
        className={styles.childSettings}
        role="group"
        aria-label={t("settings:general.mediaPreview.children.label")}
      >
        <DraftCheckbox
          draft={draft}
          set={set}
          field="mediaPreviewSound"
          disabled={!draft.mediaPreviewEnabled}
        >
          {t("settings:general.mediaPreview.sound.label")}
        </DraftCheckbox>
        <p className={styles.hint}>
          {t("settings:general.mediaPreview.sound.hint")}
        </p>
        {!isMobile && draft.mediaPreviewEnabled && (
          <>
            <div className={styles.scaleRow}>
              <span className={styles.scaleLabel}>
                {t("settings:general.mediaPreview.maxSize.label")}
              </span>
              <div
                className={styles.scaleOptions}
                role="group"
                aria-label={t("settings:general.mediaPreview.maxSize.label")}
              >
                {MEDIA_PREVIEW_MAX_SIZES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.scaleBtn} ${draft.mediaPreviewMaxSize === value ? styles.scaleBtnActive : ""}`}
                    aria-pressed={draft.mediaPreviewMaxSize === value}
                    onClick={() => set("mediaPreviewMaxSize", value)}
                  >
                    {/* ネイティブ描画の拡大表示はメインウィンドウの中に出るため、割合の基準が違う */}
                    {nativeWaylandActive
                      ? t(
                          `settings:general.mediaPreview.maxSize.windowOptions.${value}`,
                          { percent: MEDIA_PREVIEW_MAX_SIZE_PERCENT[value] },
                        )
                      : t(
                          `settings:general.mediaPreview.maxSize.options.${value}`,
                          { percent: MEDIA_PREVIEW_MAX_SIZE_PERCENT[value] },
                        )}
                  </button>
                ))}
              </div>
            </div>
            <p className={styles.hint}>
              {t("settings:general.mediaPreview.maxSize.hint")}
            </p>
          </>
        )}
        {!isMobile && (
          <>
            <DraftCheckbox
              draft={draft}
              set={set}
              field="mediaPreviewWhileInactive"
              disabled={!draft.mediaPreviewEnabled}
            >
              {t("settings:general.mediaPreview.whileInactive.label")}
            </DraftCheckbox>
            <p className={styles.hint}>
              {t("settings:general.mediaPreview.whileInactive.hint")}
            </p>
          </>
        )}
      </div>
    </section>
  );
};

/** 動画設定セクション */
export const VideoSettingsSection: React.FC<SectionProps> = ({
  draft,
  set,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.video.title")}
      </h3>
      <DraftCheckbox draft={draft} set={set} field="videoAutoPlayStopEnabled">
        {t("settings:general.video.autoPlayStop")}
      </DraftCheckbox>
    </section>
  );
};

const AdSettingsSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{t("settings:general.ad.title")}</h3>
      <DraftCheckbox draft={draft} set={set} field="hideAdEnabled">
        {t("settings:general.ad.hide")}
      </DraftCheckbox>
    </section>
  );
};

const GrokSettingsSection: React.FC<SectionProps> = ({ draft, set }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.grok.title")}
      </h3>
      <DraftCheckbox draft={draft} set={set} field="hideGrokButtonEnabled">
        {t("settings:general.grok.hide")}
      </DraftCheckbox>
    </section>
  );
};

export const ApiRateLimitSettingsSection: React.FC<SectionProps> = ({
  draft,
  set,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.apiRateLimit.title")}
      </h3>
      <DraftCheckbox draft={draft} set={set} field="apiRateLimitMonitorEnabled">
        {t("settings:general.apiRateLimit.enable")}
      </DraftCheckbox>
    </section>
  );
};

const NgWordsSection: React.FC<SectionProps & { error?: string | null }> = ({
  draft,
  set,
  error,
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.ngWords.title")}
        <HelpPopover label={t("settings:general.ngWords.helpLabel")}>
          <p>{t("settings:general.ngWords.helpLine")}</p>
          <p>
            <Trans
              i18nKey="settings:general.ngWords.helpRegex"
              components={{ code: <code /> }}
            />
          </p>
          <p>{t("settings:general.ngWords.helpExample")}</p>
        </HelpPopover>
      </h3>
      <textarea
        className={styles.cssTextarea}
        value={draft.globalNgWordsText}
        onChange={(e) => set("globalNgWordsText", e.target.value)}
        aria-label={t("settings:general.ngWords.title")}
        placeholder={t("settings:general.ngWords.placeholder")}
        spellCheck={false}
      />
      {error && (
        <p className={styles.errorText}>
          <StatusMark kind="warning" />
          {error}
        </p>
      )}
      <p className={styles.hint}>{t("settings:general.ngWords.hint")}</p>
    </section>
  );
};

const RepostHiddenUsersSection: React.FC<
  SectionProps & { error?: string | null }
> = ({ draft, set, error }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:general.repostHidden.title")}
      </h3>
      <textarea
        className={styles.cssTextarea}
        value={draft.globalRepostHiddenUserIdsText}
        onChange={(e) => set("globalRepostHiddenUserIdsText", e.target.value)}
        aria-label={t("settings:general.repostHidden.title")}
        placeholder={t("settings:general.repostHidden.placeholder")}
        spellCheck={false}
      />
      {error && (
        <p className={styles.errorText}>
          <StatusMark kind="warning" />
          {error}
        </p>
      )}
      <p className={styles.hint}>{t("settings:general.repostHidden.hint")}</p>
    </section>
  );
};

/** フィルタ系設定セクション群（グローバルNGワード・リポストを非表示にするユーザー・広告） */
export const FilterSettingsSections: React.FC<FilterSettingsSectionsProps> = ({
  draft,
  set,
  ngWordsError,
  repostHiddenUserIdsError,
}) => (
  <>
    <NgWordsSection draft={draft} set={set} error={ngWordsError} />
    <RepostHiddenUsersSection
      draft={draft}
      set={set}
      error={repostHiddenUserIdsError}
    />
    <AdSettingsSection draft={draft} set={set} />
    <GrokSettingsSection draft={draft} set={set} />
  </>
);

/** Android 専用設定セクション群（ツイート・モバイル: スワイプ切替）。表示条件は呼び出し側で制御する */
export const AndroidSettingsSections: React.FC<
  SectionProps & {
    /** 通知がオフのときの案内の状態。無ければ（または通知を表示できるなら）案内は出さない */
    notificationGuide?: VideoNotificationGuide;
  }
> = ({ draft, set, notificationGuide }) => {
  const { t } = useTranslation();
  return (
    <>
      {notificationGuide?.blocked && (
        <NotificationGuideSection
          openFailed={notificationGuide.openFailed}
          onOpenSettings={notificationGuide.openSettings}
        />
      )}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t("settings:general.android.tweetTitle")}
        </h3>
        <DraftCheckbox draft={draft} set={set} field="useXAppForCompose">
          {t("settings:general.android.useXApp")}
        </DraftCheckbox>
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t("settings:general.android.swipeTitle")}
        </h3>
        <DraftCheckbox draft={draft} set={set} field="mobileSwipeAreaEnabled">
          {t("settings:general.android.swipeEnable")}
        </DraftCheckbox>
        <label className={styles.fieldLabel}>
          {t("settings:general.android.swipeHeight")}
          {/* min/max は付けない: ネイティブの範囲検証がフォーム送信を
            ブロックしてしまうため、補正は clampSwipeAreaHeight に一元化し
            入力中は自由に編集できるようにする（確定は blur と適用時）。 */}
          <input
            type="number"
            className={styles.numberInput}
            value={draft.mobileSwipeAreaHeight}
            onChange={(e) => set("mobileSwipeAreaHeight", e.target.value)}
            onBlur={() =>
              set(
                "mobileSwipeAreaHeight",
                String(clampSwipeAreaHeight(draft.mobileSwipeAreaHeight)),
              )
            }
          />
        </label>
        <label className={styles.fieldLabel}>
          {t("settings:general.android.swipeOpacity", {
            value: draft.mobileSwipeAreaOpacity,
          })}
          <input
            type="range"
            className={styles.rangeInput}
            min={0}
            max={100}
            step={5}
            value={draft.mobileSwipeAreaOpacity}
            onChange={(e) =>
              set("mobileSwipeAreaOpacity", Number(e.target.value))
            }
          />
        </label>
        <DraftCheckbox draft={draft} set={set} field="mobileTwoColumnEnabled">
          {t("settings:general.android.multiColumn")}
        </DraftCheckbox>
        {draft.mobileTwoColumnEnabled && (
          <label className={styles.fieldLabel}>
            {t("settings:general.android.columnCount")}
            <select
              className={styles.selectInput}
              value={draft.mobileColumnCount}
              onChange={(e) => set("mobileColumnCount", Number(e.target.value))}
            >
              {MOBILE_COLUMN_COUNT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
    </>
  );
};
