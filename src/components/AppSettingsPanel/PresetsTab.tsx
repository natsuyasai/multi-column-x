import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { NAME_MAX_LENGTH } from "@/store/backupLimits";
import { orphanedExternalColumnIds } from "@/store/orphanedExternalColumns";
import { loadablePresetColumns } from "@/store/presetColumns";
import type { Account, Column, ColumnPreset } from "../../types";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog";
import styles from "./PresetsTab.module.scss";

interface LoadPresetDialogProps {
  preset: ColumnPreset;
  presets: readonly ColumnPreset[];
  accounts: readonly Account[];
  /** 現在の配置 */
  columns: readonly Column[];
  onConfirm: () => void;
  onCancel: () => void;
}

/** 現在の配置を置き換える前の確認。読み込めるカラムが無ければ、その旨だけを知らせる */
const LoadPresetDialog: React.FC<LoadPresetDialogProps> = ({
  preset,
  presets,
  accounts,
  columns,
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();
  const { name } = preset;
  const loadable = loadablePresetColumns(preset, accounts);
  const skippedCount = preset.columns.length - loadable.length;
  const lostDataCount = orphanedExternalColumnIds(
    columns,
    loadable,
    presets,
  ).length;

  if (skippedCount > 0 && loadable.length === 0) {
    return (
      <ConfirmDialog
        singleButton
        title={t("settings:presets.confirmLoad.title")}
        message={t("settings:presets.confirmLoad.nothingToLoad", { name })}
        onConfirm={onCancel}
        onCancel={onCancel}
      />
    );
  }
  const message = [
    t("settings:presets.confirmLoad.message", { name }),
    skippedCount > 0 &&
      t("settings:presets.confirmLoad.skippedSuffix", { count: skippedCount }),
    lostDataCount > 0 &&
      t("settings:presets.confirmLoad.lostDataSuffix", {
        count: lostDataCount,
      }),
  ]
    .filter(Boolean)
    .join("");
  return (
    <ConfirmDialog
      variant="danger"
      title={t("settings:presets.confirmLoad.title")}
      message={message}
      confirmLabel={t("settings:presets.load")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
};

interface PresetsTabProps {
  presets: ColumnPreset[];
  accounts: readonly Account[];
  /** 現在の配置 */
  columns: readonly Column[];
  /** 読み込み中（カラムの作り直しが終わるまで、ほかの操作を止める） */
  loading?: boolean;
  onSave: (name: string) => void;
  onLoad: (id: string) => void;
  onDelete: (id: string) => void;
}

export const PresetsTab: React.FC<PresetsTabProps> = ({
  presets,
  accounts,
  columns,
  loading = false,
  onSave,
  onLoad,
  onDelete,
}) => {
  const { t } = useTranslation();
  const [presetName, setPresetName] = useState("");
  const [presetToLoad, setPresetToLoad] = useState<ColumnPreset | null>(null);

  const handleSave = () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSave(trimmed);
    setPresetName("");
  };

  return (
    <div className={styles.container}>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t("settings:presets.saveTitle")}
        </h3>
        <div className={styles.saveRow}>
          <input
            type="text"
            className={styles.nameInput}
            aria-label={t("settings:presets.namePlaceholder")}
            placeholder={t("settings:presets.namePlaceholder")}
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            maxLength={NAME_MAX_LENGTH}
          />
          <button
            type="button"
            className={styles.saveBtn}
            onClick={handleSave}
            disabled={loading || !presetName.trim()}
          >
            {t("settings:presets.saveButton")}
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t("settings:presets.savedTitle")}
        </h3>
        {/* 読み上げに変化を伝えるため、空でも要素は置いておく */}
        <p role="status" className={styles.loading}>
          {loading && t("settings:presets.loading")}
        </p>
        {presets.length === 0 ? (
          <p className={styles.empty}>{t("settings:presets.empty")}</p>
        ) : (
          <ul className={styles.presetList}>
            {presets.map((preset) => (
              <li key={preset.id} className={styles.presetItem}>
                <span className={styles.presetName}>{preset.name}</span>
                <div className={styles.presetActions}>
                  <button
                    type="button"
                    className={styles.loadBtn}
                    onClick={() => setPresetToLoad(preset)}
                    disabled={loading}
                  >
                    {t("settings:presets.load")}
                  </button>
                  <button
                    type="button"
                    className={styles.deleteBtn}
                    onClick={() => onDelete(preset.id)}
                    disabled={loading}
                  >
                    {t("settings:presets.delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {presetToLoad && (
        <LoadPresetDialog
          preset={presetToLoad}
          presets={presets}
          accounts={accounts}
          columns={columns}
          onConfirm={() => {
            setPresetToLoad(null);
            onLoad(presetToLoad.id);
          }}
          onCancel={() => setPresetToLoad(null)}
        />
      )}
    </div>
  );
};
