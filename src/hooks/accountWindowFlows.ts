// src/hooks/accountWindowFlows.ts
// アカウントの追加・再認証ウィンドウとのやり取り（useAccounts の補助関数）
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ACCOUNT_COLORS } from "@/constants/accountColors";
import { IPC_COMMANDS, IPC_EVENTS } from "@/constants/ipc";
import i18n from "@/i18n";
import { logError } from "@/lib/log";
import { evaluateReauthIdentity } from "@/lib/reauthIdentity";
import { useAppStore } from "@/store/useAppStore";
import type { Account } from "@/types";

interface AccountWindowResult {
  accountId: string;
  dataDirectory: string;
  windowLabel: string;
  /** ログイン済みセッションの twid Cookie から取得した X ユーザー ID（mobile のみ。取得できなければ無し） */
  xUserId?: string | null;
}

// desktop: ACCOUNT_LOGIN_COMPLETE イベントの payload
interface AccountLoginCompletePayload {
  xUserId: string | null;
}

interface ReauthCompletePayload {
  accountId: string;
  xUserId: string | null;
}

// desktop 再認証: reauth_account_window の戻り（新規ログイン用の新しい空ディレクトリを含む）
interface ReauthWindowResult {
  accountId: string;
  windowLabel: string;
  newDataDirectory: string;
}

// desktop 再認証: ACCOUNT_REAUTH_COMPLETE イベントの payload
// newDataDirectory はリモート(x.com)から偽装されうるイベント経由の値のため使用しない。
// 保存先は reauth_account_window の戻り値（ReauthWindowResult.newDataDirectory）を採用する。
interface ReauthEventPayload {
  accountId: string;
  xUserId: string | null;
}

function parseReauthWindowResult(raw: string): ReauthWindowResult {
  try {
    return JSON.parse(raw) as ReauthWindowResult;
  } catch {
    throw new Error("Failed to parse reauth window response");
  }
}

export function parseAccountWindowResult(raw: string): AccountWindowResult {
  try {
    return JSON.parse(raw) as AccountWindowResult;
  } catch {
    throw new Error("Failed to parse account window response");
  }
}

/** アカウント名の入力結果から、登録するアカウントを組み立てる（色は登録数で順に割り当てる） */
export function buildAccount(
  pending: {
    accountId: string;
    dataDirectory: string;
    xUserId?: string;
  },
  name: string,
  existingCount: number,
  createdAt: string,
): Account {
  return {
    id: pending.accountId,
    label: name,
    dataDirectory: pending.dataDirectory,
    color: ACCOUNT_COLORS[existingCount % ACCOUNT_COLORS.length],
    createdAt,
    ...(pending.xUserId ? { xUserId: pending.xUserId } : {}),
  };
}

/**
 * 追加・再認証の途中で使っている保存先（まだ登録していない新しい保存先と、
 * 全カラムを作り直すまで使われる再認証前の保存先）。アプリの終了で消える
 */
const addingDataDirectories = new Set<string>();

/** 追加・再認証の途中で使っている保存先か。削除予定に載っていても削除してはならない */
export function isAddingDataDirectory(dataDirectory: string): boolean {
  return addingDataDirectories.has(dataDirectory);
}

function removePendingDeletion(dataDirectory: string): void {
  useAppStore
    .getState()
    .setPendingDataDirectoryDeletions((current) =>
      current.filter((dir) => dir !== dataDirectory),
    );
}

/**
 * 保存先が作られた時点で削除予定に登録する。名前を決める前にアプリを閉じても、
 * 次の起動の再実行で回収できる
 */
export function beginAddingDataDirectory(dataDirectory: string): void {
  addingDataDirectories.add(dataDirectory);
  useAppStore.getState().addPendingDataDirectoryDeletion(dataDirectory);
}

/**
 * 再認証で使わなくなった保存先を削除予定に登録する。全カラムを作り直すまでは古い WebView が
 * 使っているので、deleteUnusedDataDirectory を呼ぶまで再実行の対象にしない
 */
function retireDataDirectory(dataDirectory: string): void {
  beginAddingDataDirectory(dataDirectory);
}

/** アカウントに登録した保存先を削除予定から外す（addAccount の後に呼ぶ） */
export function commitAddingDataDirectory(dataDirectory: string): void {
  addingDataDirectories.delete(dataDirectory);
  removePendingDeletion(dataDirectory);
}

/**
 * アカウントの保存先を削除する。戻り値は、消せても後から作り直されうるか。
 * Linux では、終了処理中の WebKit がフォルダを作り直す。書き込みがいつ終わるかは分からないので、
 * true なら削除予定に残し、次の起動で消す（次の起動の WebView は使わないので作り直されない）。
 */
export function deleteAccountData(dataDirectory: string): Promise<boolean> {
  return invoke<boolean>(IPC_COMMANDS.DELETE_ACCOUNT_DATA, { dataDirectory });
}

/**
 * 使わなくなった保存先（ログイン済み Cookie を含みうる）を削除する。削除予定に登録してから呼ぶこと。
 * 消せれば削除予定から外し、消せないか作り直されうるなら削除予定に残す。
 */
export async function deleteUnusedDataDirectory(
  dataDirectory: string,
  logTag: string,
): Promise<void> {
  addingDataDirectories.delete(dataDirectory);
  try {
    const mayReappear = await deleteAccountData(dataDirectory);
    if (!mayReappear) removePendingDeletion(dataDirectory);
  } catch (e) {
    logError(logTag)(e);
    useAppStore.getState().addPendingDataDirectoryDeletion(dataDirectory);
  }
}

/**
 * ウィンドウの破棄（tauri://destroyed）を一度だけ購読する。
 * ウィンドウが既に無ければ破棄済みとして扱う。購読に失敗した場合は何もしない
 */
function onceWindowDestroyed(
  windowLabel: string,
  onDestroyed: () => void,
  onSubscribed: (unlisten: () => void) => void,
): void {
  import("@tauri-apps/api/webviewWindow")
    .then(({ WebviewWindow }) => {
      WebviewWindow.getByLabel(windowLabel)
        .then((win) => {
          if (!win) {
            onDestroyed();
            return;
          }
          win
            .once("tauri://destroyed", onDestroyed)
            .then(onSubscribed)
            .catch(() => {});
        })
        .catch(() => {});
    })
    .catch(() => {});
}

/** ログイン完了前にログインウィンドウが閉じられた（利用者によるキャンセル） */
class LoginWindowClosedError extends Error {}

/** アカウント追加の中断が利用者のキャンセルか（それ以外は失敗として通知する） */
export function isAccountAdditionCancelled(error: unknown): boolean {
  // mobile は Rust（open_add_account_window）が "cancelled" で reject する
  return error instanceof LoginWindowClosedError || error === "cancelled";
}

/**
 * desktop: ログイン完了イベントを待つ。完了時は onLoginComplete を呼んで resolve する。
 * ログイン完了前にウィンドウが閉じられた（キャンセル）場合は、作成済みの保存先を削除して reject する。
 */
export function waitForDesktopLogin(
  dataDirectory: string,
  windowLabel: string,
  onLoginComplete: (xUserId: string | null) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let unlistenLogin: (() => void) | null = null;
    let unlistenDestroyed: (() => void) | null = null;
    let settled = false;

    const cleanup = () => {
      settled = true;
      unlistenLogin?.();
      unlistenLogin = null;
      unlistenDestroyed?.();
      unlistenDestroyed = null;
    };

    listen<AccountLoginCompletePayload>(
      IPC_EVENTS.ACCOUNT_LOGIN_COMPLETE,
      (event) => {
        if (settled) return;
        cleanup();
        onLoginComplete(event.payload.xUserId);
        resolve();
      },
    )
      .then((fn) => {
        if (settled) fn();
        else unlistenLogin = fn;
      })
      .catch(reject);

    // ログインウィンドウを閉じたことを検出（ユーザーがキャンセル）
    onceWindowDestroyed(
      windowLabel,
      () => {
        if (settled) return;
        cleanup();
        // ログイン完了前にウィンドウを閉じた（キャンセル）場合、
        // 作成済みの保存先ディレクトリを削除する。ログイン完了後は
        // cleanup() 済みでこのリスナー自体が発火しないため、
        // 確定したアカウントのディレクトリを誤って消すことはない。
        void deleteUnusedDataDirectory(
          dataDirectory,
          "startAddAccount:deleteAccountData",
        );
        reject(new LoginWindowClosedError("Login window closed"));
      },
      (fn) => {
        if (settled) fn();
        else unlistenDestroyed = fn;
      },
    );
  });
}

type ReauthWindowOutcome =
  { kind: "complete"; xUserId: string | null } | { kind: "cancelled" };

// 再認証ウィンドウの完了イベントか、ウィンドウ破棄（キャンセル）のどちらか先に起きた方を返す。
function waitForReauthWindowOutcome(
  accountId: string,
  windowLabel: string,
): Promise<ReauthWindowOutcome> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unlistenComplete: (() => void) | null = null;
    let unlistenDestroyed: (() => void) | null = null;

    const cleanup = () => {
      unlistenComplete?.();
      unlistenComplete = null;
      unlistenDestroyed?.();
      unlistenDestroyed = null;
    };

    listen<ReauthEventPayload>(IPC_EVENTS.ACCOUNT_REAUTH_COMPLETE, (event) => {
      if (settled || event.payload.accountId !== accountId) return;
      settled = true;
      cleanup();
      resolve({ kind: "complete", xUserId: event.payload.xUserId });
    })
      .then((fn) => {
        unlistenComplete = fn;
      })
      .catch(reject);

    // 再認証ウィンドウを閉じたことを検出（ユーザーがキャンセル）
    onceWindowDestroyed(
      windowLabel,
      () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ kind: "cancelled" });
      },
      (fn) => {
        unlistenDestroyed = fn;
      },
    );
  });
}

/** 再認証フローが使う、フック側の操作 */
export interface ReauthDeps {
  updateAccount: (
    id: string,
    patch: Partial<Pick<Account, "xUserId" | "dataDirectory">>,
  ) => void;
  reloadAllWebviews?: () => void | Promise<void>;
  showReauthNotice: (message: string) => void;
}

/**
 * mobile 専用の再認証フロー。
 * reauth_account_window は AddAccount Activity（reauth モード）が
 * 終了するまでブロックする。Kotlin 側で twid 照合済みのため、
 * ここでは skip 通知の要否だけ evaluateReauthIdentity で判定する。
 */
export async function reauthOnMobile(
  account: Account,
  { updateAccount, reloadAllWebviews, showReauthNotice }: ReauthDeps,
): Promise<void> {
  const raw = await invoke<string>(IPC_COMMANDS.REAUTH_ACCOUNT_WINDOW, {
    accountId: account.id,
    dataDirectory: account.dataDirectory,
    expectedUserId: account.xUserId ?? null,
  });
  const payload = JSON.parse(raw) as ReauthCompletePayload;
  const xUserId = payload.xUserId;
  if (!xUserId) {
    showReauthNotice(i18n.t("accounts:notice.reauthFailed"));
    return;
  }

  const verdict = evaluateReauthIdentity(account.xUserId, xUserId);
  updateAccount(account.id, { xUserId });
  await reloadAllWebviews?.();
  if (verdict === "skip") {
    showReauthNotice(i18n.t("accounts:notice.reauthSkipped"));
  }
}

interface DesktopReauthResult {
  xUserId: string | null;
  windowLabel: string;
  oldDataDirectory: string;
  newDataDirectory: string;
}

const closeWindow = (label: string) =>
  invoke(IPC_COMMANDS.CLOSE_WINDOW, { label }).catch(() => {});

const deleteReauthDirectory = (dataDirectory: string) =>
  deleteUnusedDataDirectory(dataDirectory, "startReauth:deleteAccountData");

/** 保存先の切り替えが設定ファイルに書かれたか。失敗していれば一度だけ保存し直す */
async function isSwitchSaved(): Promise<boolean> {
  await useAppStore.getState().flushPendingSaves();
  if (useAppStore.getState().settingsSaveFailed) {
    await useAppStore.getState().saveSettings();
  }
  const { settingsSaveBlocked, settingsSaveFailed, restoreInProgress } =
    useAppStore.getState();
  return !settingsSaveBlocked && !settingsSaveFailed && !restoreInProgress;
}

async function applyDesktopReauthResult(
  account: Account,
  {
    xUserId,
    windowLabel,
    oldDataDirectory,
    newDataDirectory,
  }: DesktopReauthResult,
  { updateAccount, reloadAllWebviews, showReauthNotice }: ReauthDeps,
): Promise<void> {
  void closeWindow(windowLabel);

  // ログイン画面を開いたままアカウントを削除できる。登録先が無いので、新しい保存先は使わない
  if (!useAppStore.getState().accounts.some((a) => a.id === account.id)) {
    await deleteReauthDirectory(newDataDirectory);
    return;
  }

  if (!xUserId) {
    await deleteReauthDirectory(newDataDirectory);
    showReauthNotice(i18n.t("accounts:notice.reauthFailed"));
    return;
  }

  const verdict = evaluateReauthIdentity(account.xUserId, xUserId);
  if (verdict === "mismatch") {
    await deleteReauthDirectory(newDataDirectory);
    showReauthNotice(i18n.t("accounts:notice.reauthMismatch"));
    return;
  }

  // 途中でアプリが終了しても、使わない方の保存先が必ず削除予定に載っているよう、同期で切り替える
  updateAccount(account.id, {
    xUserId,
    dataDirectory: newDataDirectory,
  });
  commitAddingDataDirectory(newDataDirectory);
  retireDataDirectory(oldDataDirectory);
  // 旧保存先を使っているWebViewがまだ生きている可能性があるため、
  // 新セッションで全WebViewを作り直した後に旧保存先を削除する
  // （Windows の WebView2 はプロセス生存中フォルダをロックするため）。
  try {
    await reloadAllWebviews?.();
  } finally {
    // 書かれていなければ、次の起動の設定は古い保存先を指す。消すとログインを失うので、
    // 印を付けたまま（この起動では消さない）削除予定に残し、保存できていれば次の起動で消す
    if (await isSwitchSaved()) await deleteReauthDirectory(oldDataDirectory);
  }
  if (verdict === "skip") {
    showReauthNotice(i18n.t("accounts:notice.reauthSkipped"));
  }
}

/** desktop 専用の再認証フロー（新しい空の保存先でログインし直し、識別子を照合する） */
export async function reauthOnDesktop(
  account: Account,
  deps: ReauthDeps,
): Promise<void> {
  const oldDataDirectory = account.dataDirectory;
  const raw = await invoke<string>(IPC_COMMANDS.REAUTH_ACCOUNT_WINDOW, {
    accountId: account.id,
    dataDirectory: account.dataDirectory,
  });
  const { windowLabel, newDataDirectory } = parseReauthWindowResult(raw);
  beginAddingDataDirectory(newDataDirectory);

  let outcome: ReauthWindowOutcome;
  try {
    outcome = await waitForReauthWindowOutcome(account.id, windowLabel);
  } catch (e) {
    // 完了を受け取れないので、ログイン画面を残さない
    await closeWindow(windowLabel);
    await deleteReauthDirectory(newDataDirectory);
    throw e;
  }
  if (outcome.kind === "cancelled") {
    await deleteReauthDirectory(newDataDirectory);
    return;
  }
  await applyDesktopReauthResult(
    account,
    {
      xUserId: outcome.xUserId,
      windowLabel,
      oldDataDirectory,
      newDataDirectory,
    },
    deps,
  );
}
