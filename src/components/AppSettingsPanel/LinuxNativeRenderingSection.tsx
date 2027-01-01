import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import type { AppRelaunchError } from "@/hooks/useAppRelaunch";
import { describeAppError } from "@/lib/appError";
import styles from "./AppSettingsPanel.module.scss";
import type { SettingsDraft, SetSettingsDraft } from "./settingsDraft";

/** ネイティブ描画（Wayland）の起動時の状態と、再起動の操作 */
export interface NativeWaylandSettingsInfo {
  /** アプリ起動時に読み込んだ設定値（読み込み前は null） */
  startupEnabled: boolean | null;
  /** 実際にネイティブ描画で動いているか（確認できるまでは null） */
  active: boolean | null;
  /** 「今すぐ再起動」の失敗内容（無ければ null） */
  relaunchError: AppRelaunchError | null;
  onRelaunch: () => void;
}

interface LinuxNativeRenderingSectionProps {
  draft: SettingsDraft;
  set: SetSettingsDraft;
  /** Linux デスクトップか（それ以外では何も表示しない） */
  isLinux: boolean;
  /** 保存済みの設定値 */
  savedEnabled: boolean;
  nativeWayland?: NativeWaylandSettingsInfo;
}

const RestartNotice: React.FC<{
  /** 変更が保存済みか。未保存のまま再起動すると変更が失われるため、ボタンは保存後だけ出す */
  saved: boolean;
  nativeWayland?: NativeWaylandSettingsInfo;
}> = ({ saved, nativeWayland }) => {
  const { t } = useTranslation();
  const notice = (
    <p className={styles.hint} role="status">
      {t("settings:linuxVideo.restartNotice")}
    </p>
  );
  if (!saved || !nativeWayland) return notice;
  const { relaunchError, onRelaunch } = nativeWayland;
  return (
    <>
      <div className={styles.inlineRow}>
        {notice}
        <button
          type="button"
          className={styles.applyAllBtn}
          onClick={onRelaunch}
        >
          {t("settings:linuxVideo.relaunch")}
        </button>
      </div>
      {relaunchError && (
        <p className={styles.errorText} role="alert">
          <StatusMark kind="warning" />
          {describeAppError(relaunchError, t)}
        </p>
      )}
    </>
  );
};

/** Linux の描画方式（ネイティブ描画）の設定。Linux 以外では何も表示しない */
export const LinuxNativeRenderingSection: React.FC<
  LinuxNativeRenderingSectionProps
> = ({ draft, set, isLinux, savedEnabled, nativeWayland }) => {
  const { t } = useTranslation();
  if (!isLinux) return null;

  const startupEnabled = nativeWayland?.startupEnabled ?? savedEnabled;
  const changed = draft.linuxNativeWaylandEnabled !== startupEnabled;

  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:linuxRendering.title")}
      </h3>
      <label className={styles.checkLabel}>
        <input
          type="checkbox"
          checked={draft.linuxNativeWaylandEnabled}
          onChange={(e) => set("linuxNativeWaylandEnabled", e.target.checked)}
        />
        {t("settings:linuxRendering.enable")}
      </label>
      <p className={styles.hint}>{t("settings:linuxRendering.hint")}</p>
      <p className={styles.hint}>{t("settings:linuxRendering.limits")}</p>
      <p className={styles.hint}>{t("settings:linuxRendering.recovery")}</p>
      {startupEnabled && nativeWayland?.active === false && (
        <p className={styles.hint}>{t("settings:linuxRendering.inactive")}</p>
      )}
      {changed && (
        <RestartNotice
          saved={savedEnabled !== startupEnabled}
          nativeWayland={nativeWayland}
        />
      )}
    </section>
  );
};
