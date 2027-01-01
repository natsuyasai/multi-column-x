import React, { useId, useRef } from "react";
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
  LinuxNativeRenderingSection,
  type NativeWaylandSettingsInfo,
} from "./LinuxNativeRenderingSection";
import {
  LinuxVideoPlaybackSection,
  type H264SettingsInfo,
} from "./LinuxVideoPlaybackSection";
import { PanelFooter } from "./PanelFooter";
import { PanelHeader } from "./PanelHeader";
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
import {
  useColumnLayoutDraft,
  type ColumnLayoutDraft,
} from "./useColumnLayoutDraft";
import { useDataDirectoryDeletionRetry } from "./useDataDirectoryDeletionRetry";
import { useNavCollapsed } from "./useNavCollapsed";
import { usePresetActions } from "./usePresetActions";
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
  /** Linux デスクトップか（Linux 向けセクションの表示条件） */
  isLinux?: boolean;
  /** アプリ起動時に読み込んだハードウェアデコード設定。未指定なら settings の値を使う */
  startupHardwareVideoDecodeEnabled?: boolean;
  /** ネイティブ描画（Linux）の起動時の状態と、再起動の操作 */
  nativeWayland?: NativeWaylandSettingsInfo;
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
  loadPreset: (id: string) => Promise<void>;
  presetLoading: boolean;
  backup: ReturnType<typeof useBackupFlow>;
  notificationGuide: VideoNotificationGuide;
  dataDirectoryDeletionRetry: ReturnType<typeof useDataDirectoryDeletionRetry>;
  layout: ColumnLayoutDraft;
  onDraggingChange: (dragging: boolean) => void;
}

function renderDisplayCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <>
      <DisplaySettingsSection draft={ctx.draft} set={ctx.set} />
      <LinuxNativeRenderingSection
        draft={ctx.draft}
        set={ctx.set}
        isLinux={ctx.isLinux && !ctx.isMobile}
        savedEnabled={ctx.settings.linuxNativeWaylandEnabled}
        nativeWayland={ctx.nativeWayland}
      />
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
  const nativeWaylandActive = ctx.nativeWayland?.active === true;
  return (
    <>
      <VideoSettingsSection draft={ctx.draft} set={ctx.set} />
      <PopupSettingsSection
        draft={ctx.draft}
        set={ctx.set}
        isMobile={ctx.isMobile}
        nativeWaylandActive={nativeWaylandActive}
      />
      <MediaPreviewSettingsSection
        draft={ctx.draft}
        set={ctx.set}
        isMobile={ctx.isMobile}
        nativeWaylandActive={nativeWaylandActive}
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
      layout={ctx.layout}
      isMobile={ctx.isMobile}
      onDraggingChange={ctx.onDraggingChange}
    />
  );
}

function renderPresetsCategory(ctx: CategoryRenderContext): React.ReactNode {
  return (
    <PresetsTab
      presets={ctx.settings.presets ?? []}
      accounts={ctx.accounts}
      onSave={(name) => ctx.savePreset(name)}
      columns={ctx.columns}
      loading={ctx.presetLoading}
      onLoad={(presetId) => void ctx.loadPreset(presetId)}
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
          isLinux={ctx.isLinux}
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

/** この環境で表示するカテゴリ */
function categoriesFor(isMobile: boolean): SettingsCategoryDef[] {
  const platform = currentPlatformName();
  return visibleCategories({
    isMobile,
    extensionsSupported: isExtensionsSupported(platform, isMobile),
  });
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

interface PanelBodyProps {
  isMobile: boolean;
  shownDef: SettingsCategoryDef | undefined;
  page: React.ReactNode;
  /** Android の一覧と、デスクトップのサイドナビに渡す内容 */
  list: React.ComponentProps<typeof SettingsCategoryList>;
  current: SettingsCategoryId;
  onSelect: (id: SettingsCategoryId) => void;
  navId: string;
  /** 左ナビを出さない（ヘッダーのカテゴリボタンに替わる） */
  navCollapsed: boolean;
}

/** ヘッダーと下部の欄の間。Android は一覧か詳細、デスクトップはサイドナビと本文 */
const PanelBody: React.FC<PanelBodyProps> = ({
  isMobile,
  shownDef,
  page,
  list,
  current,
  onSelect,
  navId,
  navCollapsed,
}) => {
  const { t } = useTranslation();
  const navItemId = (id: SettingsCategoryId) => `${navId}-nav-${id}`;
  const currentLabel = t(`settings:panel.categories.${current}.label`);
  // カラム配置は全幅を使い、高さを確保するため見出しも出さない（region の名前はナビ項目が持つ）
  const isFullPage = shownDef?.id === "layout";

  if (isMobile) {
    return (
      <div className={styles.content}>
        {shownDef ? page : <SettingsCategoryList {...list} />}
      </div>
    );
  }
  return (
    <div className={styles.body}>
      {!navCollapsed && (
        <SettingsCategoryNav
          categories={list.categories}
          current={current}
          dirty={list.dirty}
          errorCategory={list.errorCategory}
          itemId={navItemId}
          onSelect={onSelect}
        />
      )}
      <div
        className={styles.content}
        id={`${navId}-panel`}
        role="region"
        aria-labelledby={navCollapsed ? undefined : navItemId(current)}
        aria-label={navCollapsed ? currentLabel : undefined}
      >
        <div className={isFullPage ? styles.pageFull : styles.pageLimited}>
          {shownDef && !isFullPage && !navCollapsed && (
            <h3 className={styles.pageTitle}>{currentLabel}</h3>
          )}
          {page}
        </div>
      </div>
    </div>
  );
};

/** カラム配置のドラッグ中は、Esc でダイアログを閉じずドラッグの取り消しに使う */
function useDraggingFlag() {
  const draggingRef = useRef(false);
  return {
    isDragging: () => draggingRef.current,
    onDraggingChange: (dragging: boolean) => {
      draggingRef.current = dragging;
    },
  };
}

export const AppSettingsPanel: React.FC<AppSettingsPanelProps> = (props) => {
  const {
    settings,
    onApply,
    onApplyColumnDefaults,
    onReplaceColumnsAndRecreate,
    onClose,
    isLinux = false,
  } = props;
  const { t } = useTranslation();
  const isMobile = useAppStore((s) => s.isMobile);
  const presetActions = usePresetActions(props.onLoadPreset, onClose);
  const titleId = useId();
  const navId = useId();
  const { panelRef, navCollapsed } = useNavCollapsed(isMobile);
  const backup = useBackupFlow(onReplaceColumnsAndRecreate, onClose);
  // 一覧と詳細で共有するため、パネルで 1 回だけ確認する（デスクトップでは問い合わせない）
  const notificationGuide = useVideoNotificationGuide(isMobile);

  const categories = categoriesFor(isMobile);
  const {
    activeCategory,
    setActiveCategory,
    mobileDetail,
    setMobileDetail,
    showValidationErrorCategory,
  } = useSettingsCategoryNavigation(isMobile);
  const layout = useColumnLayoutDraft(props.columns);
  const dragging = useDraggingFlag();
  // Android は並び順だけを変えるので、未割当があっても適用できる
  const blockingUnassignedCount = isMobile ? 0 : layout.unassignedCount;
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
    layout: {
      dirty: layout.dirty,
      blocked: blockingUnassignedCount > 0,
      apply: () => props.onApplyLayout(layout.merge(props.columns)),
    },
  });
  const unapplied: ReadonlySet<SettingsCategoryId> = layout.dirty
    ? new Set<SettingsCategoryId>([...dirty, "layout"])
    : dirty;

  const dataDirectoryDeletionRetry = useDataDirectoryDeletionRetry(
    props.onRetryDataDirectoryDeletion,
  );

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
    onApplyDefaultsToAllColumns: () =>
      onApplyColumnDefaults(toColumnDefaults(draft)),
    ...presetActions,
    backup,
    notificationGuide,
    dataDirectoryDeletionRetry,
    layout,
    onDraggingChange: dragging.onDraggingChange,
    onOpenOfficialSettings: () => {
      if (layout.dirty) guard.requestLeave(props.onOpenOfficialSettings);
      else props.onOpenOfficialSettings();
    },
  };

  // 下書きを持つカテゴリを表示中か、未適用の変更・エラーがあれば「キャンセル / 適用」を出す
  const showApplyFooter =
    shownDef?.mode === "draft" ||
    shownDef?.mode === "layout" ||
    unapplied.size > 0 ||
    hasValidationError;

  return (
    <ModalDialog
      className={styles.overlay}
      aria-labelledby={titleId}
      onEscape={guard.confirmOpen ? noop : guard.requestClose}
      passEscape={dragging.isDragging}
    >
      <div className={styles.panel} ref={panelRef}>
        <PanelHeader
          titleId={titleId}
          detailCategory={isMobile ? shownDef?.id : undefined}
          onBack={() => setMobileDetail(null)}
          onRequestClose={guard.requestClose}
          categoryMenu={
            navCollapsed
              ? {
                  categories,
                  current: activeCategory,
                  dirty: unapplied,
                  errorCategory,
                  onSelect: setActiveCategory,
                }
              : undefined
          }
        />

        <PanelBody
          isMobile={isMobile}
          shownDef={shownDef}
          page={renderCategoryPage(shownDef, renderContext, handleApply)}
          list={{
            categories,
            dirty: unapplied,
            errorCategory,
            onOpen: setMobileDetail,
            notices: categoryNotices(notificationGuide.blocked, t),
          }}
          current={activeCategory}
          onSelect={setActiveCategory}
          navId={navId}
          navCollapsed={navCollapsed}
        />

        <PanelFooter
          showApplyFooter={showApplyFooter}
          changedCount={layout.changedCount}
          blockingUnassignedCount={blockingUnassignedCount}
          revert={
            shownCategory === "layout"
              ? { disabled: !layout.dirty, onRevert: layout.reset }
              : undefined
          }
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
