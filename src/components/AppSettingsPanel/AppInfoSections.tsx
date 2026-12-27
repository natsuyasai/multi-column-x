import React, { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import { RELEASES_PAGE_URL } from "@/lib/githubRelease";
import { logError } from "@/lib/log";
import { userGuideTopUrl } from "@/lib/userGuide";
import { openReleasePage } from "@/services/releasePage";
import { openUserGuideTop } from "@/services/userGuidePage";
import styles from "./AppSettingsPanel.module.scss";

interface OfficialSettingsSectionProps {
  onOpenOfficialSettings: () => void;
}

/** 「X公式設定」セクション（ドラフト非依存） */
export const OfficialSettingsSection: React.FC<
  OfficialSettingsSectionProps
> = ({ onOpenOfficialSettings }) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:info.officialSettings.title")}
      </h3>
      <p className={styles.hint}>{t("settings:info.officialSettings.hint")}</p>
      <button
        type="button"
        className={styles.applyAllBtn}
        onClick={onOpenOfficialSettings}
      >
        {t("settings:info.officialSettings.open")}
      </button>
    </section>
  );
};

interface MaintenanceSectionsProps {
  onReloadAllWebviews: () => void;
  pendingDataDirectoryDeletionCount: number;
  retryingDataDirectoryDeletion: boolean;
  dataDirectoryDeletionRetryResult: "idle" | "success" | "remaining";
  dataDirectoryDeletionRemainingCount: number;
  onRetryDataDirectoryDeletion: () => void;
}

/** 「WebView」「データフォルダの削除」セクション（ドラフト非依存） */
export const MaintenanceSections: React.FC<MaintenanceSectionsProps> = ({
  onReloadAllWebviews,
  pendingDataDirectoryDeletionCount,
  retryingDataDirectoryDeletion,
  dataDirectoryDeletionRetryResult,
  dataDirectoryDeletionRemainingCount,
  onRetryDataDirectoryDeletion,
}) => {
  const { t } = useTranslation();
  const hasPendingDeletion = pendingDataDirectoryDeletionCount > 0;
  // 消せたものから予定を外れるので、すべて成功すると件数は先に 0 になる。結果を見せるまで節を残す
  const deletionSucceeded =
    !hasPendingDeletion && dataDirectoryDeletionRetryResult === "success";
  return (
    <>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t("settings:info.webview.title")}
        </h3>
        <p className={styles.hint}>{t("settings:info.webview.hint")}</p>
        <button
          type="button"
          className={styles.applyAllBtn}
          onClick={onReloadAllWebviews}
        >
          {t("settings:info.webview.reload")}
        </button>
      </section>

      {(hasPendingDeletion ||
        retryingDataDirectoryDeletion ||
        deletionSucceeded) && (
        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>
            {t("settings:info.dataDir.title")}
          </h3>
          {hasPendingDeletion && (
            <p className={styles.hint}>
              {t("settings:info.dataDir.pending", {
                count: pendingDataDirectoryDeletionCount,
              })}
            </p>
          )}
          {(hasPendingDeletion || retryingDataDirectoryDeletion) && (
            <button
              type="button"
              className={styles.applyAllBtn}
              onClick={onRetryDataDirectoryDeletion}
              disabled={retryingDataDirectoryDeletion}
            >
              {retryingDataDirectoryDeletion
                ? t("settings:info.dataDir.deleting")
                : t("settings:info.dataDir.retry")}
            </button>
          )}
          {deletionSucceeded && !retryingDataDirectoryDeletion && (
            <p role="status" className={styles.hint}>
              <StatusMark kind="success" />
              {t("settings:info.dataDir.success")}
            </p>
          )}
          {dataDirectoryDeletionRetryResult === "remaining" && (
            <p className={styles.hint}>
              <StatusMark kind="warning" />
              {t("settings:info.dataDir.remaining", {
                count: dataDirectoryDeletionRemainingCount,
              })}
            </p>
          )}
        </section>
      )}
    </>
  );
};

interface AboutAppSectionProps {
  appVersion: string;
  updateChecking: boolean;
  updateManualResult: "idle" | "none" | "error";
  onCheckUpdate: () => void;
}

/** 「アプリ情報」セクション（現在のバージョン・リリースページへのリンク・更新の確認） */
export const AboutAppSection: React.FC<AboutAppSectionProps> = ({
  appVersion,
  updateChecking,
  updateManualResult,
  onCheckUpdate,
}) => {
  const { t } = useTranslation();
  const resultRef = useRef<HTMLParagraphElement>(null);
  // 結果が変わったときだけ見える位置へ寄せる（依存を増やすと再描画のたびに引き戻される）
  useEffect(() => {
    if (updateManualResult === "idle") return;
    resultRef.current?.scrollIntoView({ block: "nearest" });
  }, [updateManualResult]);
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{t("settings:info.app.title")}</h3>
      <p className={styles.hint}>
        {t("settings:info.app.version", { version: appVersion })}
      </p>
      <p className={styles.hintLinkRow}>
        <a
          className={styles.hintLink}
          href={RELEASES_PAGE_URL}
          onClick={(e) => {
            // WebView 内での遷移を防ぎ、既定ブラウザで開く
            e.preventDefault();
            openReleasePage().catch(
              logError("AppInfoSections:openReleasePage"),
            );
          }}
        >
          {t("settings:info.app.releases")}
        </a>
      </p>
      <button
        type="button"
        className={styles.applyAllBtn}
        onClick={onCheckUpdate}
        disabled={updateChecking}
      >
        {updateChecking
          ? t("settings:info.app.checking")
          : t("settings:info.app.check")}
      </button>
      {updateManualResult === "none" && (
        <p
          ref={resultRef}
          role="status"
          className={`${styles.hint} ${styles.updateResult}`}
        >
          <StatusMark kind="success" />
          {t("settings:info.app.upToDate")}
        </p>
      )}
      {updateManualResult === "error" && (
        <p
          ref={resultRef}
          role="status"
          className={`${styles.hint} ${styles.updateResult}`}
        >
          <StatusMark kind="warning" />
          {t("settings:info.app.checkFailed")}
        </p>
      )}
    </section>
  );
};

/** 「ヘルプ」セクション（利用ガイドのトップページを既定ブラウザで開くリンク） */
export const UserGuideSection: React.FC = () => {
  const { t, i18n } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{t("settings:info.guide.title")}</h3>
      <p className={styles.hint}>{t("settings:info.guide.hint")}</p>
      <p className={styles.hintLinkRow}>
        <a
          className={styles.hintLink}
          href={userGuideTopUrl(i18n.language)}
          onClick={(e) => {
            // WebView 内での遷移を防ぎ、既定ブラウザで開く（設定画面と未適用の変更はそのまま）
            e.preventDefault();
            openUserGuideTop(i18n.language).catch(
              logError("AppInfoSections:openUserGuide"),
            );
          }}
        >
          {t("settings:info.guide.open")}
        </a>
      </p>
    </section>
  );
};
