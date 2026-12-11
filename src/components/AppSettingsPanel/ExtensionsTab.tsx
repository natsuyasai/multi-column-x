import React from "react";
import { useTranslation } from "react-i18next";
import { StatusMark } from "@/components/StatusMark/StatusMark";
import type { AppTFunction } from "@/i18n/types";
import { describeAppError } from "@/lib/appError";
import type { ExtensionPageKind } from "@/services/extensions";
import type { DetectResult, ExtensionBrowser, ExtensionEntry } from "@/types";
import styles from "./ExtensionsTab.module.scss";
import {
  DETECT_KEY,
  PICK_KEY,
  useExtensionsTab,
  type ExtensionsTabOperations,
} from "./useExtensionsTab";

type ExtensionsTabProps = ExtensionsTabOperations;

const BROWSER_LABELS: Record<ExtensionBrowser, string> = {
  chrome: "Chrome",
  edge: "Edge",
};

function describeSource(entry: ExtensionEntry, t: AppTFunction): string {
  if (entry.source.kind === "folder") return entry.source.path;
  const browser = BROWSER_LABELS[entry.source.browser ?? "chrome"];
  return t("settings:extensions.sourceProfile", {
    browser,
    profile: entry.source.profile,
  });
}

/** 名前が解決できなかった拡張機能（名前が空）の表示名 */
function displayName(name: string, t: AppTFunction): string {
  return name === "" ? t("settings:extensions.unnamed") : name;
}

interface DetectedCandidateListProps {
  detected: DetectResult;
  busy: boolean;
  busyKey: string | null;
  onAddChrome: (chromeId: string) => Promise<void>;
}

/** 検出したブラウザの拡張機能（追加候補）の一覧 */
const DetectedCandidateList: React.FC<DetectedCandidateListProps> = ({
  detected,
  busy,
  busyKey,
  onAddChrome,
}) => {
  const { t } = useTranslation();
  return (
    <ul
      className={styles.list}
      aria-label={t("settings:extensions.candidatesLabel")}
    >
      {detected.items.length === 0 && (
        <li className={styles.note}>{t("settings:extensions.noCandidates")}</li>
      )}
      {detected.items.map((item) => (
        <li key={item.chromeId} className={styles.row}>
          <span className={styles.name}>{displayName(item.name, t)}</span>
          <span className={styles.meta}>
            {t("settings:extensions.candidateMeta", {
              browser: BROWSER_LABELS[item.browser],
              profile: item.profile,
            })}
          </span>
          {item.added && (
            <span className={styles.badge}>
              <StatusMark kind="success" />
              {t("settings:extensions.added")}
            </span>
          )}
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => void onAddChrome(item.chromeId)}
            disabled={busy || item.added}
            aria-busy={busyKey === `chrome:${item.chromeId}`}
            aria-label={t("settings:extensions.addLabel", {
              name: displayName(item.name, t),
            })}
          >
            {t("settings:extensions.add")}
          </button>
        </li>
      ))}
    </ul>
  );
};

interface AddExtensionSectionProps {
  busy: boolean;
  busyKey: string | null;
  failure: { error: unknown } | null;
  detected: DetectResult | null;
  onDetect: () => Promise<void>;
  onAddFromFolder: () => Promise<void>;
  onAddChrome: (chromeId: string) => Promise<void>;
}

/** 「拡張機能の追加」セクション（注意書き・検出・フォルダから追加・候補一覧） */
const AddExtensionSection: React.FC<AddExtensionSectionProps> = ({
  busy,
  busyKey,
  failure,
  detected,
  onDetect,
  onAddFromFolder,
  onAddChrome,
}) => {
  const { t } = useTranslation();
  const storagePathGuideLines = [
    t("settings:extensions.storagePath.location"),
    t("settings:extensions.storagePath.example"),
    t("settings:extensions.storagePath.others"),
  ];
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:extensions.addTitle")}
      </h3>
      <p className={styles.note}>{t("settings:extensions.addNote")}</p>
      <div className={styles.guide}>
        {storagePathGuideLines.map((line) => (
          <p key={line} className={styles.note}>
            {line}
          </p>
        ))}
      </div>
      <p className={styles.note} role="note">
        {t("settings:extensions.trustNotice")}
      </p>
      <p className={styles.note}>
        {t("settings:extensions.unsupportedNotice")}
      </p>
      <p className={styles.note}>{t("settings:extensions.reloadNotice")}</p>
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void onDetect()}
          disabled={busy}
          aria-busy={busyKey === DETECT_KEY}
          aria-label={t("settings:extensions.detect")}
        >
          {t("settings:extensions.detect")}
        </button>
        <button
          type="button"
          className={styles.primaryBtn}
          onClick={() => void onAddFromFolder()}
          disabled={busy}
          aria-busy={busyKey === PICK_KEY}
          aria-label={t("settings:extensions.addFromFolder")}
        >
          {t("settings:extensions.addFromFolder")}
        </button>
      </div>
      {failure && (
        <p role="alert" className={`${styles.message} ${styles.error}`}>
          <StatusMark kind="warning" />
          {describeAppError(failure.error, t)}
        </p>
      )}
      {detected && !detected.browserFound && (
        <p role="status" className={`${styles.message} ${styles.warning}`}>
          <StatusMark kind="warning" />
          {t("settings:extensions.browserNotFound")}
        </p>
      )}
      {detected?.browserFound && (
        <DetectedCandidateList
          detected={detected}
          busy={busy}
          busyKey={busyKey}
          onAddChrome={onAddChrome}
        />
      )}
    </section>
  );
};

interface InstalledExtensionRowProps {
  entry: ExtensionEntry;
  accountId: string | null;
  busy: boolean;
  busyKey: string | null;
  onToggle: (entry: ExtensionEntry, enabled: boolean) => Promise<void>;
  onOpen: (entry: ExtensionEntry, kind: ExtensionPageKind) => Promise<void>;
  onRemove: (entry: ExtensionEntry) => Promise<void>;
}

/** 追加済みの拡張機能 1 件の行（有効切替・ポップアップ・オプション・削除） */
const InstalledExtensionRow: React.FC<InstalledExtensionRowProps> = ({
  entry,
  accountId,
  busy,
  busyKey,
  onToggle,
  onOpen,
  onRemove,
}) => {
  const { t } = useTranslation();
  const pageDisabled =
    busy || !entry.enabled || entry.missing || accountId === null;
  const pageTitle =
    accountId === null ? t("settings:extensions.accountRequired") : undefined;
  return (
    <li className={styles.row}>
      <div className={styles.nameBlock}>
        <span className={styles.name}>{displayName(entry.name, t)}</span>
        <span className={styles.meta}>{describeSource(entry, t)}</span>
      </div>
      {entry.missing && (
        <span className={`${styles.badge} ${styles.badgeWarn}`}>
          <StatusMark kind="warning" />
          {t("settings:extensions.missing")}
        </span>
      )}
      <label className={styles.toggle}>
        <input
          type="checkbox"
          checked={entry.enabled}
          onChange={(e) => void onToggle(entry, e.target.checked)}
          disabled={busy || entry.missing}
          aria-label={t("settings:extensions.enableLabel", {
            name: displayName(entry.name, t),
          })}
        />
        {t("settings:extensions.enabled")}
      </label>
      {entry.hasPopup && (
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void onOpen(entry, "popup")}
          disabled={pageDisabled}
          title={pageTitle}
          aria-label={t("settings:extensions.openPopupLabel", {
            name: displayName(entry.name, t),
          })}
        >
          {t("settings:extensions.openPopup")}
        </button>
      )}
      {entry.hasOptions && (
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={() => void onOpen(entry, "options")}
          disabled={pageDisabled}
          title={pageTitle}
          aria-label={t("settings:extensions.openOptionsLabel", {
            name: displayName(entry.name, t),
          })}
        >
          {t("settings:extensions.openOptions")}
        </button>
      )}
      <button
        type="button"
        className={styles.dangerBtn}
        onClick={() => void onRemove(entry)}
        disabled={busy}
        aria-busy={busyKey === `remove:${entry.id}`}
        aria-label={t("settings:extensions.removeLabel", {
          name: displayName(entry.name, t),
        })}
      >
        {t("settings:extensions.remove")}
      </button>
    </li>
  );
};

type InstalledExtensionsSectionProps = Omit<
  InstalledExtensionRowProps,
  "entry"
> & { entries: ExtensionEntry[] };

/** 「追加済みの拡張機能」セクション */
const InstalledExtensionsSection: React.FC<InstalledExtensionsSectionProps> = ({
  entries,
  ...rowProps
}) => {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>
        {t("settings:extensions.installedTitle")}
      </h3>
      {entries.length === 0 ? (
        <p className={styles.note}>{t("settings:extensions.installedEmpty")}</p>
      ) : (
        <ul
          className={styles.list}
          aria-label={t("settings:extensions.installedTitle")}
        >
          {entries.map((entry) => (
            <InstalledExtensionRow key={entry.id} entry={entry} {...rowProps} />
          ))}
        </ul>
      )}
    </section>
  );
};

export const ExtensionsTab: React.FC<ExtensionsTabProps> = (props) => {
  const {
    entries,
    detected,
    busyKey,
    busy,
    failure,
    handleAddFromFolder,
    handleDetect,
    handleAddChrome,
    handleToggle,
    handleRemove,
    handleOpen,
  } = useExtensionsTab(props);

  return (
    <div className={styles.container} aria-busy={busy}>
      <AddExtensionSection
        busy={busy}
        busyKey={busyKey}
        failure={failure}
        detected={detected}
        onDetect={handleDetect}
        onAddFromFolder={handleAddFromFolder}
        onAddChrome={handleAddChrome}
      />
      <InstalledExtensionsSection
        entries={entries}
        accountId={props.accountId}
        busy={busy}
        busyKey={busyKey}
        onToggle={handleToggle}
        onOpen={handleOpen}
        onRemove={handleRemove}
      />
    </div>
  );
};
