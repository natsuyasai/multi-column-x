import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { ModalDialog } from "@/components/ModalDialog/ModalDialog";
import type { AppTFunction } from "@/i18n/types";
import {
  currentPlatformName,
  isExtensionsSupported,
} from "@/lib/extensionsSupport";
import type { ReplaceColumnsAndRecreate } from "@/services/backup";
import {
  addChromeExtension,
  addExtensionFromFolder,
  detectChromeExtensions,
  listExtensions,
  openExtensionPage,
  pickExtensionFolder,
  removeExtension,
  setExtensionEnabled,
} from "@/services/extensions";
import { useBackupFlow } from "../../hooks/useBackupFlow";
import { useAppStore } from "../../store/useAppStore";
import type {
  GlobalSettings,
  Column,
  Account,
  ColumnSettings,
} from "../../types";
import { UnsavedChangesDialog } from "../UnsavedChangesDialog/UnsavedChangesDialog";
import {
  AboutAppSection,
  MaintenanceSections,
  OfficialSettingsSection,
  UserGuideSection,
} from "./AppInfoSections";
import styles from "./AppSettingsPanel.module.scss";
import { AutoReloadSettingsSection } from "./AutoReloadSettingsSection";
import { BackupTab } from "./BackupTab";
import { ColumnDefaultsSections } from "./ColumnDefaultsSections";
import { ColumnLayoutTab } from "./ColumnLayoutTab";
import { DisplaySettingsSection } from "./DisplaySettingsSection";
import { ExtensionsTab } from "./ExtensionsTab";
import {
  AndroidSettingsSections,
  ApiRateLimitSettingsSection,
  FilterSettingsSections,
  MediaPreviewSettingsSection,
  PopupSettingsSection,
  VideoSettingsSection,
} from "./GeneralSettingsSections";
import {
  LinuxVideoPlaybackSection,
  type H264SettingsInfo,
} from "./LinuxVideoPlaybackSection";
import { PresetsTab } from "./PresetsTab";
import {
  visibleCategories,
  type SettingsCategoryDef,
  type SettingsCategoryId,
} from "./settingsCategories";
import { SettingsCategoryList } from "./SettingsCategoryList";
import { SettingsCategoryNav } from "./SettingsCategoryNav";
import {
  toColumnDefaults,
  type SetSettingsDraft,
  type SettingsDraft,
} from "./settingsDraft";
import { useAppSettingsDraft } from "./useAppSettingsDraft";
import { useDataDirectoryDeletionRetry } from "./useDataDirectoryDeletionRetry";
import { useSettingsCategoryNavigation } from "./useSettingsCategoryNavigation";
import {
  useVideoNotificationGuide,
  type VideoNotificationGuide,
} from "./useVideoNotificationGuide";

interface AppSettingsPanelProps {
  settings: GlobalSettings;
  columns: Column[];
  accounts: Account[];
  onApply: (patch: Partial<GlobalSettings>) => void;
  onApplyLayout: (columns: Column[]) => void;
  onApplyColumnDefaults: (
    patch: Omit<
      ColumnSettings,
      | "visibleLinks"
      | "ngWords"
      | "repostHiddenUserIds"
      | "whitelistEnabled"
      | "whitelistWords"
      | "returnToLastReadEnabled"
    >,
  ) => void;
  onReloadAllWebviews: () => void;
  onLoadPreset: (id: string) => Promise<void>;
  /** バックアップ復元: 旧カラムの WebView 破棄 → ストア置換 → WebView 再生成 */
  onReplaceColumnsAndRecreate: ReplaceColumnsAndRecreate;
  /** 拡張機能の追加・削除・有効無効の変更に成功したとき（全カラムの再読込に使う） */
  onExtensionsChanged: () => void;
  /** 拡張機能のポップアップ / オプションを開くアカウント。決まらなければ null */
  extensionPageAccountId: string | null;
  appVersion: string;
  updateChecking: boolean;
  updateManualResult: "idle" | "none" | "error";
  onCheckUpdate: () => void;
  onOpenOfficialSettings: () => void;
  onClose: () => void;
  pendingDataDirectoryDeletionCount: number;
  onRetryDataDirectoryDeletion: () => Promise<{ remaining: number }>;
  /** Linux デスクトップか（動画再生設定セクションの表示条件） */
  isLinux?: boolean;
  /** アプリ起動時に読み込んだハードウェアデコード設定。未指定なら settings の値を使う */
  startupHardwareVideoDecodeEnabled?: boolean;
  /** H.264 有効化の状態と操作（AppImage のときのみ表示に使われる） */
  h264Setup?: H264SettingsInfo;
}

/** カテゴリの描画に必要な値（パネルの props と、パネル内の下書き・状態） */
interface CategoryRenderContext extends AppSettingsPanelProps {
  isLinux: boolean;
  isMobile: boolean;
  draft: SettingsDraft;
  set: SetSettingsDraft;
  ngWordsError: string | null;
  repostHiddenUserIdsError: string | null;
  onApplyDefaultsToAllColumns: () => void;
  savePreset: (name: string) => void;
  deletePreset: (id: string) => void;
  backup: ReturnType<typeof useBackupFlow>;
  notificationGuide: VideoNotificationGuide;
  dataDirectoryDeletionRetry: ReturnType<typeof useDataDirectoryDeletionRetry>;
}

function renderDisplayCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <>
      <DisplaySettingsSection draft={ctx.draft} set={ctx.set} />
      <ApiRateLimitSettingsSection draft={ctx.draft} set={ctx.set} />
    </>
  );
}

function renderFilterCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <>
      <OfficialSettingsSection
        onOpenOfficialSettings={ctx.onOpenOfficialSettings}
      />
      <FilterSettingsSections
        draft={ctx.draft}
        set={ctx.set}
        ngWordsError={ctx.ngWordsError}
        repostHiddenUserIdsError={ctx.repostHiddenUserIdsError}
      />
    </>
  );
}

function renderMediaCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <>
      <VideoSettingsSection draft={ctx.draft} set={ctx.set} />
      <PopupSettingsSection
        draft={ctx.draft}
        set={ctx.set}
        isMobile={ctx.isMobile}
      />
      <MediaPreviewSettingsSection
        draft={ctx.draft}
        set={ctx.set}
        isMobile={ctx.isMobile}
      />
      <LinuxVideoPlaybackSection
        draft={ctx.draft}
        set={ctx.set}
        isLinux={ctx.isLinux && !ctx.isMobile}
        startupHardwareVideoDecodeEnabled={
          ctx.startupHardwareVideoDecodeEnabled ??
          ctx.settings.hardwareVideoDecodeEnabled
        }
        h264={ctx.h264Setup}
      />
    </>
  );
}

function renderLayoutCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <ColumnLayoutTab
      columns={ctx.columns}
      accounts={ctx.accounts}
      onApply={(updatedColumns) => {
        ctx.onApplyLayout(updatedColumns);
        ctx.onClose();
      }}
      onCancel={ctx.onClose}
      isMobile={ctx.isMobile}
    />
  );
}

function renderPresetsCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <PresetsTab
      presets={ctx.settings.presets ?? []}
      onSave={(name) => ctx.savePreset(name)}
      onLoad={(presetId) => {
        // WebView の作り直し完了を待ってから閉じる。dialogOpenRef が
        // 開いている間に作り直させることで、退避状態を維持したまま
        // プリセットのカラムを構築し、ダイアログを閉じた瞬間に
        // App 側の anyDialogOpen effect が通常座標へ再表示する。
        void ctx.onLoadPreset(presetId).then(() => ctx.onClose());
      }}
      onDelete={(presetId) => ctx.deletePreset(presetId)}
    />
  );
}

function renderExtensionsCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <ExtensionsTab
      accountId={ctx.extensionPageAccountId}
      onExtensionsChanged={ctx.onExtensionsChanged}
      listExtensions={listExtensions}
      detectChromeExtensions={detectChromeExtensions}
      pickFolder={pickExtensionFolder}
      addFromFolder={addExtensionFromFolder}
      addChrome={addChromeExtension}
      setEnabled={setExtensionEnabled}
      remove={removeExtension}
      openPage={openExtensionPage}
    />
  );
}

function renderBackupCategory({
  backup,
}: CategoryRenderContext): React.ReactNode {
  return (
    <BackupTab
      accounts={backup.accounts}
      step={backup.step}
      content={backup.content}
      mapping={backup.mapping}
      busy={backup.busy}
      saveBlocked={backup.saveBlocked}
      message={backup.message}
      onExport={() => void backup.exportToFile()}
      onPickFile={() => void backup.pickFile()}
      onChangeMapping={backup.changeMapping}
      onCancel={backup.cancel}
      onProceedToConfirm={backup.proceedToConfirm}
      onBackToMapping={backup.backToMapping}
      onExecute={() => void backup.execute()}
    />
  );
}

function renderMaintenanceCategory(
  ctx: CategoryRenderContext,
): React.ReactNode {
  const retry = ctx.dataDirectoryDeletionRetry;
  return (
    <MaintenanceSections
      onReloadAllWebviews={() => {
        ctx.onReloadAllWebviews();
        ctx.onClose();
      }}
      pendingDataDirectoryDeletionCount={ctx.pendingDataDirectoryDeletionCount}
      retryingDataDirectoryDeletion={retry.retrying}
      dataDirectoryDeletionRetryResult={retry.result}
      dataDirectoryDeletionRemainingCount={retry.remainingCount}
      onRetryDataDirectoryDeletion={retry.retry}
    />
  );
}

function renderCategory(
  id: SettingsCategoryId,
  ctx: CategoryRenderContext,
): React.ReactNode {
  switch (id) {
    case "display":
      return renderDisplayCategory(ctx);
    case "filter":
      return renderFilterCategory(ctx);
    case "media":
      return renderMediaCategory(ctx);
    case "autoReload":
      return (
        <AutoReloadSettingsSection
          draft={ctx.draft}
          set={ctx.set}
          isMobile={ctx.isMobile}
        />
      );
    case "columnDefaults":
      return (
        <ColumnDefaultsSections
          draft={ctx.draft}
          set={ctx.set}
          onApplyToAllColumns={ctx.onApplyDefaultsToAllColumns}
          columns={ctx.columns}
        />
      );
    case "android":
      return (
        <AndroidSettingsSections
          draft={ctx.draft}
          set={ctx.set}
          notificationGuide={ctx.notificationGuide}
        />
      );
    case "layout":
      return renderLayoutCategory(ctx);
    case "presets":
      return renderPresetsCategory(ctx);
    case "extensions":
      return renderExtensionsCategory(ctx);
    case "backup":
      return renderBackupCategory(ctx);
    case "maintenance":
      return renderMaintenanceCategory(ctx);
    case "about":
      return (
        <>
          <AboutAppSection
            appVersion={ctx.appVersion}
            updateChecking={ctx.updateChecking}
            updateManualResult={ctx.updateManualResult}
            onCheckUpdate={ctx.onCheckUpdate}
          />
          <UserGuideSection />
        </>
      );
  }
}

/** 一覧の行に出す注記。通知を表示できないときは「Android専用」に「通知オフ」を出す */
function categoryNotices(
  notificationsBlocked: boolean,
  t: AppTFunction,
): Partial<Record<SettingsCategoryId, string>> | undefined {
  return notificationsBlocked
    ? { android: t("settings:panel.notices.notificationsOff") }
    : undefined;
}

/** カテゴリのページ本体。下書き対象のカテゴリは Enter で適用できるよう form で包む */
function renderCategoryPage(
  def: SettingsCategoryDef | undefined,
  ctx: CategoryRenderContext,
  onSubmitApply: () => void,
): React.ReactNode {
  if (!def) return null;
  const body = renderCategory(def.id, ctx);
  return def.mode === "draft" ? (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmitApply();
      }}
    >
      {body}
    </form>
  ) : (
    body
  );
}

interface PanelHeaderProps {
  titleId: string;
  title: string;
  /** Android の詳細画面表示中なら戻るボタンを出す */
  showBack: boolean;
  onBack: () => void;
  onRequestClose: () => void;
}

const PanelHeader: React.FC<PanelHeaderProps> = ({
  titleId,
  title,
  showBack,
  onBack,
  onRequestClose,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        {showBack && (
          <button
            type="button"
            className={styles.backBtn}
            onClick={onBack}
            aria-label={t("settings:panel.actions.back")}
          >
            ‹
          </button>
        )}
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
      </div>
      <button
        type="button"
        className={styles.closeBtn}
        onClick={onRequestClose}
        aria-label={t("settings:panel.close")}
      >
        ✕
      </button>
    </div>
  );
};

interface PanelFooterProps {
  showApplyFooter: boolean;
  onCancel: () => void;
  onApply: () => void;
  onRequestClose: () => void;
}

const PanelFooter: React.FC<PanelFooterProps> = ({
  showApplyFooter,
  onCancel,
  onApply,
  onRequestClose,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles.actions}>
      {showApplyFooter ? (
        <>
          <button type="button" className={styles.cancelBtn} onClick={onCancel}>
            {t("settings:panel.actions.cancel")}
          </button>
          <button type="button" className={styles.applyBtn} onClick={onApply}>
            {t("settings:panel.actions.apply")}
          </button>
        </>
      ) : (
        <button
          type="button"
          className={styles.cancelBtn}
          onClick={onRequestClose}
        >
          {t("settings:panel.actions.close")}
        </button>
      )}
    </div>
  );
};

export const AppSettingsPanel: React.FC<AppSettingsPanelProps> = (props) => {
  const {
    settings,
    onApply,
    onApplyColumnDefaults,
    onReplaceColumnsAndRecreate,
    onClose,
    onRetryDataDirectoryDeletion,
    isLinux = false,
  } = props;
  const { t } = useTranslation();
  const isMobile = useAppStore((s) => s.isMobile);
  const { savePreset, deletePreset } = useAppStore();
  const titleId = useId();
  const navId = useId();
  const extensionsSupported = isExtensionsSupported(
    currentPlatformName(),
    isMobile,
  );
  const backup = useBackupFlow(onReplaceColumnsAndRecreate, onClose);
  // 一覧と詳細で共有するため、パネルで 1 回だけ確認する（デスクトップでは問い合わせない）
  const notificationGuide = useVideoNotificationGuide(isMobile);

  const categories = visibleCategories({ isMobile, extensionsSupported });
  const {
    activeCategory,
    setActiveCategory,
    mobileDetail,
    setMobileDetail,
    showValidationErrorCategory,
  } = useSettingsCategoryNavigation(isMobile);
  const {
    draft,
    set,
    dirty,
    guard,
    noop,
    ngWordsError,
    repostHiddenUserIdsError,
    hasValidationError,
    errorCategory,
    handleApply,
  } = useAppSettingsDraft({
    settings,
    onApply,
    onClose,
    t,
    onValidationError: showValidationErrorCategory,
  });

  const dataDirectoryDeletionRetry = useDataDirectoryDeletionRetry(
    onRetryDataDirectoryDeletion,
  );

  const handleApplyColumnDefaults = () => {
    onApplyColumnDefaults(toColumnDefaults(draft));
  };

  const navItemId = (id: SettingsCategoryId) => `${navId}-nav-${id}`;
  const panelId = `${navId}-panel`;

  /** 一覧（Android）なら null。それ以外は表示中のカテゴリ */
  const shownCategory = isMobile ? mobileDetail : activeCategory;
  const shownDef = categories.find((c) => c.id === shownCategory);

  const renderContext: CategoryRenderContext = {
    ...props,
    isLinux,
    isMobile,
    draft,
    set,
    ngWordsError,
    repostHiddenUserIdsError,
    onApplyDefaultsToAllColumns: handleApplyColumnDefaults,
    savePreset,
    deletePreset,
    backup,
    notificationGuide,
    dataDirectoryDeletionRetry,
  };

  const renderPage = () =>
    renderCategoryPage(shownDef, renderContext, handleApply);

  // 下書き対象のカテゴリ、または Android の一覧（未適用の変更・エラーがあるとき）だけ「キャンセル / 適用」を出す
  const showApplyFooter = shownDef
    ? shownDef.mode === "draft"
    : isMobile && (dirty.size > 0 || hasValidationError);

  const mobileDetailDef = isMobile ? shownDef : undefined;
  const headerTitle = mobileDetailDef
    ? t(`settings:panel.categories.${mobileDetailDef.id}.label`)
    : t("settings:panel.title");

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={titleId}
      onEscape={guard.confirmOpen ? noop : guard.requestClose}
    >
      <div className={styles.panel}>
        <PanelHeader
          titleId={titleId}
          title={headerTitle}
          showBack={mobileDetailDef !== undefined}
          onBack={() => setMobileDetail(null)}
          onRequestClose={guard.requestClose}
        />

        {isMobile ? (
          <div className={styles.content}>
            {shownDef ? (
              renderPage()
            ) : (
              <SettingsCategoryList
                categories={categories}
                dirty={dirty}
                errorCategory={errorCategory}
                onOpen={setMobileDetail}
                notices={categoryNotices(notificationGuide.blocked, t)}
              />
            )}
          </div>
        ) : (
          <div className={styles.body}>
            <SettingsCategoryNav
              categories={categories}
              current={activeCategory}
              dirty={dirty}
              errorCategory={errorCategory}
              itemId={navItemId}
              onSelect={setActiveCategory}
            />
            <div
              className={styles.content}
              id={panelId}
              role="region"
              aria-labelledby={navItemId(activeCategory)}
            >
              {shownDef && (
                <h3 className={styles.pageTitle}>
                  {t(`settings:panel.categories.${shownDef.id}.label`)}
                </h3>
              )}
              {renderPage()}
            </div>
          </div>
        )}

        <PanelFooter
          showApplyFooter={showApplyFooter}
          onCancel={onClose}
          onApply={handleApply}
          onRequestClose={guard.requestClose}
        />
      </div>
      {guard.confirmOpen && (
        <UnsavedChangesDialog
          onDiscard={guard.confirmDiscard}
          onBack={guard.cancelConfirm}
        />
      )}
    </ModalDialog>
  );
};
