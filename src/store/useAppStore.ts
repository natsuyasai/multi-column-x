import { invoke } from "@tauri-apps/api/core";
import { create, type StoreApi } from "zustand";
import i18n from "@/i18n";
import { IPC_COMMANDS } from "../constants/ipc";
import { sortByOrder } from "../lib/columnOrder";
import { isExternalColumnDataDirectory } from "../lib/dataDirectoryGuard";
import { logError } from "../lib/log";
import {
  deleteExternalColumnData,
  keepExternalColumnData,
  needsLaterDeletion,
} from "../services/externalColumn";
import type {
  Account,
  ApiRateLimitBucket,
  AppSettings,
  Column,
  ColumnPreset,
  GlobalSettings,
  LoadSettingsResult,
} from "../types";
import { DEFAULT_GLOBAL_SETTINGS } from "../types";
import {
  recordLeftoverDataDirectories,
  takeLeftoverDataDirectory,
} from "./leftoverDataDirectories";
import { orphanedExternalColumnIds } from "./orphanedExternalColumns";
import { loadablePresetColumns } from "./presetColumns";

/** 設定の読み込み失敗時にユーザーへ見せる通知文（退避先があればそのパスを含める） */
function loadFailedNotice(backupPath: string | null): string {
  if (!backupPath) return i18n.t("messages:settings.loadFailed.withoutBackup");
  return i18n.t("messages:settings.loadFailed.withBackup", { backupPath });
}

/** 存在しないアカウントを指す既定アカウントの指定を外す（指定が無ければ先頭のアカウントが既定になる） */
function withoutMissingDefaultAccount(
  globalSettings: GlobalSettings,
  accounts: Account[],
): GlobalSettings {
  const id = globalSettings.defaultAccountId;
  if (!id || accounts.some((a) => a.id === id)) return globalSettings;
  return { ...globalSettings, defaultAccountId: undefined };
}

/**
 * 削除予定から、存在する外部サイトカラムのフォルダを外す。閉じたカラムはプリセットの読み込みで
 * 同じフォルダのまま戻りうる。載せたままだと、別のプリセットへ移って使用中でなくなったときに、
 * プリセットがまだ参照しているログイン情報ごと消える。
 * アカウントの保存先は外さない（登録を消す前に削除予定へ載せるため）。
 */
function withoutRestoredColumnDirectories(
  dirs: string[],
  columns: Column[],
): string[] {
  const restored = dirs.filter((dir) =>
    isExternalColumnDataDirectory(dir, columns),
  );
  // この起動で使うので、前回の起動の残りではなくなる
  restored.forEach(takeLeftoverDataDirectory);
  return dirs.filter((dir) => !restored.includes(dir));
}

export function migrateColumn(
  col: Partial<Column> &
    Pick<
      Column,
      "id" | "accountId" | "pageType" | "width" | "order" | "settings"
    >,
): Column {
  const gridCol =
    col.gridCol != null && col.gridCol >= 1
      ? col.gridCol
      : (col.order ?? 0) + 1;
  const gridRow = col.gridRow != null && col.gridRow >= 1 ? col.gridRow : 1;
  return {
    heightMode: "auto" as const,
    ...col,
    gridRow,
    gridCol,
    // 旧バージョンの保存データには repostHiddenUserIds が無いため空配列で補う
    settings: {
      ...col.settings,
      repostHiddenUserIds: col.settings.repostHiddenUserIds ?? [],
    },
  };
}

interface AppStore {
  accounts: Account[];
  columns: Column[];
  globalSettings: GlobalSettings;
  isLoaded: boolean;
  settingsSaveBlocked: boolean;
  /** 直近の保存が失敗したか（ディスクの内容が画面より古い） */
  settingsSaveFailed: boolean;
  /** バックアップ復元の実行中。true の間は自動保存を発行しない */
  restoreInProgress: boolean;
  beginRestore: () => void;
  /** 復元を終える。復元中に抑止した保存があれば1回発行する */
  finishRestore: () => void;
  /** 復元結果をメモリへ反映する（保存は発行しない。ディスクは apply_restore が更新済み）。accounts は置き換えない */
  applyRestoredSettings: (settings: AppSettings) => void;
  /** これまでに要求された保存がすべて完了するまで待つ。成否は settingsSaveFailed で見る（失敗しても reject しない） */
  flushPendingSaves: () => Promise<void>;
  /**
   * これまでの変更を設定ファイルに書き終えるまで待ち、書けたかを返す。失敗していれば一度だけ保存し直す。
   * 手放したデータは、これが true になってから消すこと。次の起動の設定がまだ使うデータを消すと、ログインが失われる
   */
  ensureSettingsSaved: () => Promise<boolean>;
  /** 設定の読み込み・保存の失敗を知らせる文言 */
  settingsLoadNotice: string | null;
  dismissSettingsLoadNotice: () => void;
  topBarExpanded: boolean;
  setTopBarExpanded: (v: boolean) => void;
  isMobile: boolean;
  setIsMobile: (v: boolean) => void;
  profileApiSupported: boolean;
  setProfileApiSupported: (v: boolean) => void;
  unreadCounts: Record<string, number>;
  setUnreadCount: (columnId: string, count: number) => void;
  clearUnreadCount: (columnId: string) => void;
  apiRateLimits: Record<string, Record<string, ApiRateLimitBucket>>; // accountId -> bucketKey -> bucket
  setApiRateLimit: (accountId: string, bucket: ApiRateLimitBucket) => void;
  loadSettings: () => Promise<void>;
  saveSettings: () => Promise<void>;
  addAccount: (account: Account) => void;
  updateAccount: (
    id: string,
    patch: Partial<
      Pick<Account, "label" | "color" | "xUserId" | "dataDirectory">
    >,
  ) => void;
  removeAccount: (id: string) => void;
  addColumn: (column: Column) => void;
  removeColumn: (id: string) => void;
  removeColumnsByAccount: (accountId: string) => void;
  addPendingDataDirectoryDeletion: (dir: string) => void;
  setPendingDataDirectoryDeletions: (
    dirs: string[] | ((current: string[]) => string[]),
  ) => void;
  updateColumn: (id: string, patch: Partial<Column>) => void;
  updateGlobalSettings: (patch: Partial<GlobalSettings>) => void;
  replaceColumns: (columns: Column[]) => void;
  savePreset: (name: string) => void;
  loadPreset: (id: string) => void;
  deletePreset: (id: string) => void;
  /**
   * candidates のうち、どこからも参照されなくなった外部サイトカラムのデータフォルダを消す。
   * これまでに要求された保存の完了を待ち、保存できていなければ何もしない
   */
  deleteUnreferencedExternalData: (candidates: Column[]) => Promise<void>;
}

// saveSettings の直列化用チェーン。呼び出しごとにこのチェーンへ連結し、
// 前の保存が完了(成功/失敗いずれも)してから次の保存を実行することで、
// 最後に要求された保存が最後に書き込まれることを保証する。
let saveChain: Promise<void> = Promise.resolve();
// 復元中に抑止した保存の要求があったか。finishRestore で1回だけやり直す。
let saveDeferredDuringRestore = false;
// 続いている保存の失敗を、利用者に知らせ済みか。変更のたびに同じ通知を出さないために持つ。
let saveFailureNotified = false;

type SetState = StoreApi<AppStore>["setState"];
type GetState = StoreApi<AppStore>["getState"];

/** 永続化しない画面状態（トップバー・端末種別・未読数・レート制限など） */
function createUiSlice(set: SetState) {
  return {
    settingsLoadNotice: null,
    dismissSettingsLoadNotice: () => set({ settingsLoadNotice: null }),
    topBarExpanded: false,
    setTopBarExpanded: (v: boolean) => set({ topBarExpanded: v }),
    isMobile: false,
    setIsMobile: (v: boolean) => set({ isMobile: v }),
    profileApiSupported: false,
    setProfileApiSupported: (v: boolean) => set({ profileApiSupported: v }),
    unreadCounts: {},
    setUnreadCount: (columnId: string, count: number) =>
      set((state) => ({
        unreadCounts: { ...state.unreadCounts, [columnId]: count },
      })),
    clearUnreadCount: (columnId: string) =>
      set((state) => ({
        unreadCounts: { ...state.unreadCounts, [columnId]: 0 },
      })),
    apiRateLimits: {},
    setApiRateLimit: (accountId: string, bucket: ApiRateLimitBucket) =>
      set((state) => ({
        apiRateLimits: {
          ...state.apiRateLimits,
          [accountId]: {
            ...state.apiRateLimits[accountId],
            [bucket.bucketKey]: bucket,
          },
        },
      })),
  } satisfies Partial<AppStore>;
}

/** バックアップ復元の開始・終了と、復元結果のメモリ反映 */
function createRestoreSlice(set: SetState, get: GetState) {
  return {
    restoreInProgress: false,
    beginRestore: () => {
      saveDeferredDuringRestore = false;
      set({ restoreInProgress: true });
    },
    finishRestore: () => {
      // 解除してから保存する（順序を逆にすると保存がまた捨てられる）
      set({ restoreInProgress: false });
      if (!saveDeferredDuringRestore) return;
      saveDeferredDuringRestore = false;
      void get().saveSettings();
    },
    applyRestoredSettings: (settings: AppSettings) => {
      keepExternalColumnData(get().columns, settings.columns);
      set(({ globalSettings: current }) => ({
        columns: sortByOrder(settings.columns.map(migrateColumn)),
        globalSettings: {
          ...DEFAULT_GLOBAL_SETTINGS,
          ...settings.globalSettings,
          // 復元しない項目。復元中の変更（再認証で登録された削除予定など）はまだ保存されておらず、
          // 復元結果の値は古いので、メモリの値を残して finishRestore の保存に任せる
          pendingDataDirectoryDeletions: withoutRestoredColumnDirectories(
            current.pendingDataDirectoryDeletions,
            settings.columns,
          ),
          uiScale: current.uiScale,
          hardwareVideoDecodeEnabled: current.hardwareVideoDecodeEnabled,
          h264DownloadPromptDismissed: current.h264DownloadPromptDismissed,
          linuxNativeWaylandEnabled: current.linuxNativeWaylandEnabled,
          columnSuspendEnabled: current.columnSuspendEnabled,
        },
      }));
    },
  } satisfies Partial<AppStore>;
}

/** 保存の失敗が続いている間に 1 回だけ知らせる。表示中の通知は上書きせず、次の失敗で知らせる */
function notifySaveFailure(set: SetState, get: GetState) {
  if (saveFailureNotified || get().settingsLoadNotice !== null) return;
  saveFailureNotified = true;
  set({ settingsLoadNotice: i18n.t("messages:settings.saveFailed") });
}

/** 設定ファイルの読み込みと、直列化された保存 */
function createPersistenceSlice(set: SetState, get: GetState) {
  return {
    isLoaded: false,
    settingsSaveBlocked: false,
    settingsSaveFailed: false,
    flushPendingSaves: () => saveChain,
    ensureSettingsSaved: async () => {
      await saveChain;
      if (get().settingsSaveFailed) await get().saveSettings();
      const { settingsSaveBlocked, settingsSaveFailed, restoreInProgress } =
        get();
      return !settingsSaveBlocked && !settingsSaveFailed && !restoreInProgress;
    },

    loadSettings: async () => {
      try {
        const { settings, loadFailed, backupPath } =
          await invoke<LoadSettingsResult>(IPC_COMMANDS.LOAD_SETTINGS);
        recordLeftoverDataDirectories(
          settings.globalSettings?.pendingDataDirectoryDeletions ?? [],
          settings.accounts,
          settings.columns,
        );
        set({
          accounts: settings.accounts,
          columns: sortByOrder(settings.columns.map(migrateColumn)),
          // 以前の版では、アカウントを削除しても既定の指定が残っていた
          globalSettings: withoutMissingDefaultAccount(
            {
              ...DEFAULT_GLOBAL_SETTINGS,
              ...settings.globalSettings,
              pendingDataDirectoryDeletions: withoutRestoredColumnDirectories(
                settings.globalSettings?.pendingDataDirectoryDeletions ?? [],
                settings.columns,
              ),
            },
            settings.accounts,
          ),
          isLoaded: true,
          settingsSaveBlocked: false,
          settingsLoadNotice: loadFailed ? loadFailedNotice(backupPath) : null,
        });
      } catch {
        // 既定状態のまま保存すると保存済みの設定を空で上書きしてしまうため、保存を止める。
        set({
          isLoaded: true,
          settingsSaveBlocked: true,
          settingsLoadNotice: i18n.t("messages:settings.loadFailed.error"),
        });
      }
    },

    saveSettings: () => {
      // 復元中は保存を発行しない（要求時点で判定する）。復元前に積まれた保存は
      // 復元開始前に flushPendingSaves で完了させる。復元中に抑止した保存は
      // 記録しておき、finishRestore で解除後に1回やり直す。
      if (get().restoreInProgress) {
        saveDeferredDuringRestore = true;
        return saveChain;
      }
      // 前の保存の完了を待ってから実行する。状態は実行時点(get())で読むため、
      // 連続して呼ばれても最後に書き込まれるのは最新の状態になる。
      saveChain = saveChain.then(async () => {
        if (get().settingsSaveBlocked) return;
        const { accounts, columns, globalSettings } = get();
        try {
          await invoke(IPC_COMMANDS.SAVE_SETTINGS, {
            settings: { accounts, columns, globalSettings },
          });
          saveFailureNotified = false;
          if (get().settingsSaveFailed) set({ settingsSaveFailed: false });
        } catch (e) {
          logError("saveSettings")(e);
          set({ settingsSaveFailed: true });
          notifySaveFailure(set, get);
        }
      });
      return saveChain;
    },
  } satisfies Partial<AppStore>;
}

/** アカウントの追加・更新・削除（変更のたびに保存する） */
function createAccountActions(set: SetState, get: GetState) {
  return {
    accounts: [],

    addAccount: (account: Account) => {
      set((state) => ({ accounts: [...state.accounts, account] }));
      get().saveSettings();
    },

    updateAccount: (
      id: string,
      patch: Parameters<AppStore["updateAccount"]>[1],
    ) => {
      set((state) => ({
        accounts: state.accounts.map((a) =>
          a.id === id ? { ...a, ...patch } : a,
        ),
      }));
      get().saveSettings();
    },

    removeAccount: (id: string) => {
      set((state) => {
        const accounts = state.accounts.filter((a) => a.id !== id);
        return {
          accounts,
          globalSettings: withoutMissingDefaultAccount(
            state.globalSettings,
            accounts,
          ),
        };
      });
      get().saveSettings();
    },
  } satisfies Partial<AppStore>;
}

/** カラムの追加・更新・削除・置き換え（変更のたびに保存する） */
function createColumnActions(set: SetState, get: GetState) {
  return {
    columns: [],

    addColumn: (column: Column) => {
      set((state) => ({ columns: [...state.columns, column] }));
      get().saveSettings();
    },

    removeColumn: (id: string) => {
      set((state) => ({ columns: state.columns.filter((c) => c.id !== id) }));
      get().saveSettings();
    },

    removeColumnsByAccount: (accountId: string) => {
      set((state) => ({
        columns: state.columns.filter((c) => c.accountId !== accountId),
      }));
      get().saveSettings();
    },

    updateColumn: (id: string, patch: Partial<Column>) => {
      set((state) => ({
        columns: state.columns.map((c) =>
          c.id === id ? { ...c, ...patch } : c,
        ),
      }));
      get().saveSettings();
    },

    replaceColumns: (columns: Column[]) => {
      set({ columns });
      get().saveSettings();
    },
  } satisfies Partial<AppStore>;
}

/** グローバル設定（データフォルダの削除予定を含む）の更新（変更のたびに保存する） */
function createGlobalSettingsActions(set: SetState, get: GetState) {
  return {
    globalSettings: DEFAULT_GLOBAL_SETTINGS,

    addPendingDataDirectoryDeletion: (dir: string) =>
      get().setPendingDataDirectoryDeletions((current) =>
        current.includes(dir) ? current : [...current, dir],
      ),

    setPendingDataDirectoryDeletions: (
      dirs: string[] | ((current: string[]) => string[]),
    ) => {
      set((state) => ({
        globalSettings: {
          ...state.globalSettings,
          pendingDataDirectoryDeletions: withoutRestoredColumnDirectories(
            typeof dirs === "function"
              ? dirs(state.globalSettings.pendingDataDirectoryDeletions)
              : dirs,
            state.columns,
          ),
        },
      }));
      get().saveSettings();
    },

    updateGlobalSettings: (patch: Partial<GlobalSettings>) => {
      set((state) => ({
        globalSettings: { ...state.globalSettings, ...patch },
      }));
      get().saveSettings();
    },
  } satisfies Partial<AppStore>;
}

/** 参照されなくなった外部サイトカラムのデータフォルダを消す。参照を外した変更の保存を要求してから呼ぶこと */
async function deleteOrphanedExternalData(
  get: GetState,
  candidates: Column[],
): Promise<void> {
  if (!(await get().ensureSettingsSaved())) return;
  const state = get();
  const ids = orphanedExternalColumnIds(
    candidates,
    state.columns,
    state.globalSettings.presets,
  );
  for (const id of ids) {
    const result = await deleteExternalColumnData(id).catch((e) => {
      logError("deleteOrphanedExternalData")(e);
      return null;
    });
    // 使用中などで消せなかったフォルダは次回起動時に消す
    if (result && needsLaterDeletion(result.outcome)) {
      get().addPendingDataDirectoryDeletion(result.directory);
    }
  }
}

/** カラム構成のプリセットの保存・読み込み・削除（変更のたびに保存する） */
function createPresetActions(set: SetState, get: GetState) {
  return {
    deleteUnreferencedExternalData: (candidates: Column[]) =>
      deleteOrphanedExternalData(get, candidates),

    savePreset: (name: string) => {
      const { columns, globalSettings } = get();
      const preset: ColumnPreset = {
        id: crypto.randomUUID(),
        name,
        columns: columns.map((c) => ({ ...c })),
      };
      const presets = [...globalSettings.presets, preset];
      set((state) => ({
        globalSettings: { ...state.globalSettings, presets },
      }));
      get().saveSettings();
    },

    loadPreset: (id: string) => {
      const { accounts, columns: before, globalSettings } = get();
      const preset = globalSettings.presets.find((p) => p.id === id);
      if (!preset) return;
      const columns = loadablePresetColumns(preset, accounts);
      // 1 件も読み込めないプリセットで、現在の配置を消さない
      if (columns.length === 0 && preset.columns.length > 0) return;
      set((state) => ({
        columns: columns.map((c) => ({ ...c })),
        globalSettings: {
          ...state.globalSettings,
          pendingDataDirectoryDeletions: withoutRestoredColumnDirectories(
            state.globalSettings.pendingDataDirectoryDeletions,
            columns,
          ),
        },
      }));
      keepExternalColumnData(before, columns);
      get().saveSettings();
      void deleteOrphanedExternalData(get, before);
    },

    deletePreset: (id: string) => {
      const deleted = get().globalSettings.presets.find((p) => p.id === id);
      set((state) => ({
        globalSettings: {
          ...state.globalSettings,
          presets: state.globalSettings.presets.filter((p) => p.id !== id),
        },
      }));
      get().saveSettings();
      void deleteOrphanedExternalData(get, deleted?.columns ?? []);
    },
  } satisfies Partial<AppStore>;
}

export const useAppStore = create<AppStore>((set, get) => ({
  ...createAccountActions(set, get),
  ...createColumnActions(set, get),
  ...createGlobalSettingsActions(set, get),
  ...createPersistenceSlice(set, get),
  ...createRestoreSlice(set, get),
  ...createUiSlice(set),
  ...createPresetActions(set, get),
}));

/** そのカラムが現在のストアに存在するか（直列の一斉読み込みで、順番が来るまでに削除されたカラムを飛ばす判定） */
export function isColumnInStore(columnId: string): boolean {
  return useAppStore.getState().columns.some((c) => c.id === columnId);
}
