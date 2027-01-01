// src/hooks/useWebviewEvents.ts
// カラム WebView から emit されるイベントの listen をまとめたフック
import { listen } from "@tauri-apps/api/event";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { useEffect, useRef } from "react";
import i18n from "@/i18n";
import { isComposeColumn, isExternalColumn } from "@/lib/columnKind";
import { IPC_EVENTS, WEBVIEW_LABELS, WEBVIEW_SCRIPTS } from "../constants/ipc";
import { acceptOfficialSettingsReport } from "../lib/officialSettingsSnapshot";
import { autoReloadScheduler } from "../services/autoReloadScheduler";
import { wakeColumnAndWaitForPage } from "../services/columnSuspender";
import { evalInColumn } from "../services/columnWebview";
import { useAppStore } from "../store/useAppStore";
import { isColumnSuspended } from "../store/useColumnSuspendStore";
import { getColumnLabel } from "../types";
import type { ApiRateLimitBucket, Column } from "../types";

/** WebView 内の横ホイールを受け取ってスクロールバーを動かす */
export function useWebviewScrollRelay(
  scrollbarRef: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const unlisten = listen<number>(IPC_EVENTS.WEBVIEW_SCROLL, (e) => {
      const el = scrollbarRef.current;
      if (el) el.scrollLeft += e.payload;
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [scrollbarRef]);
}

// useColumnCrashRecovery は useColumnCrashRecovery.ts に移した。既存 import 互換のため再エクスポートする。
export { useColumnCrashRecovery } from "./useColumnCrashRecovery";

/**
 * カラム WebView がOSフォーカスを得た（Windowsのみ発火）ことを検知して、
 * 対象カラムの未読バッジを自動的にクリアする。
 * Rust が WebView2 の GotFocus イベントから emit する column-webview-focused を listen する。
 */
export function useColumnFocusClearsUnread(
  clearUnreadCount: (columnId: string) => void,
) {
  useEffect(() => {
    const unlisten = listen<string>(IPC_EVENTS.COLUMN_WEBVIEW_FOCUSED, (e) => {
      clearUnreadCount(e.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [clearUnreadCount]);
}

/**
 * 通知許可のリクエスト試行済みフラグ（モジュールレベルでキャッシュ）。
 * 一度リクエストして拒否された場合、新着のたびに OS 許可ダイアログを
 * 繰り返し要求しないようにするためのガード。
 * OS 設定側で後から許可された場合は isPermissionGranted() が true を返すため
 * このフラグに関わらず通知は送信される。
 */
let hasRequestedNotificationPermission = false;

/**
 * テスト専用: モジュールレベルの許可リクエスト試行済みフラグをリセットする。
 * 本体コードから呼び出してはいけない。
 */
export function __resetNotificationPermissionCacheForTests(): void {
  hasRequestedNotificationPermission = false;
}

/** 通知を送る直前に許可状態を確認し、未許可なら一度だけ許可をリクエストする */
async function ensureNotificationPermissionGranted(): Promise<boolean> {
  if (await isPermissionGranted()) {
    return true;
  }
  if (hasRequestedNotificationPermission) {
    return false;
  }
  hasRequestedNotificationPermission = true;
  const permission = await requestPermission();
  return permission === "granted";
}

async function notifyNewPosts(columnName: string): Promise<void> {
  const granted = await ensureNotificationPermissionGranted();
  if (!granted) return;
  sendNotification({
    title: i18n.t("messages:notification.newPostsTitle"),
    body: i18n.t("messages:notification.newPostsBody", { columnName }),
  });
}

/** inject script からの新着カウントを受け、desktopNotifyEnabled が有効なカラムのみバッジ更新とデスクトップ通知を行う */
export function useNewPostsNotification(
  setUnreadCount: (columnId: string, count: number) => void,
) {
  useEffect(() => {
    const unlisten = listen<{ label: string; count: number }>(
      IPC_EVENTS.WEBVIEW_NEW_POSTS_COUNT,
      (e) => {
        const { label, count } = e.payload;
        const columnId = label.replace(WEBVIEW_LABELS.COLUMN_PREFIX, "");

        const col = useAppStore
          .getState()
          .columns.find((c) => c.id === columnId);
        if (!col?.settings.desktopNotifyEnabled) return;
        // 投稿カラムは通知の設定を表示しないため、保存値がオンでも通知しない
        if (isComposeColumn(col)) return;

        setUnreadCount(columnId, count);

        if (col.settings.autoReloadEnabled && count > 0) {
          const columnName = getColumnLabel(col, i18n.t);
          void notifyNewPosts(columnName);
        }
      },
    );
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [setUnreadCount]);
}

/**
 * inject script からのAPIレート制限ヘッダ通知を受け、Rust側（WebviewRegistry / ComposeSession）が
 * 解決したaccountIdに紐づけてstoreへ反映する。
 * カラムWebViewだけでなく常駐コンポーズWebView経由の投稿もaccountIdを取りこぼさない。
 */
export function useApiRateLimitReports(
  setApiRateLimit: (accountId: string, bucket: ApiRateLimitBucket) => void,
) {
  useEffect(() => {
    const unlisten = listen<{
      label: string;
      bucketKey: string;
      limit: number;
      remaining: number;
      reset: number;
      accountId: string | null;
    }>(IPC_EVENTS.WEBVIEW_API_RATE_LIMIT, (e) => {
      const { bucketKey, limit, remaining, reset, accountId } = e.payload;
      if (!accountId) return;

      setApiRateLimit(accountId, {
        bucketKey,
        limit,
        remaining,
        reset,
        updatedAt: Date.now(),
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [setApiRateLimit]);
}

/**
 * inject script からのタイムライン取得の応答通知を受け、Rust 側が解決した accountId のまま
 * 自動更新のスケジューラへ渡す（429/403・残量の低下による自動停止の入力）。
 * API レート制限モニターの設定（apiRateLimitMonitorEnabled）は読まない。
 */
export function useTimelineResponseReports() {
  useEffect(() => {
    const unlisten = listen<{
      label: string;
      accountId: string | null;
      status: number;
      limit?: number | null;
      remaining?: number | null;
      reset?: number | null;
    }>(IPC_EVENTS.WEBVIEW_TIMELINE_RESPONSE, (e) => {
      const { accountId, status, limit, remaining, reset } = e.payload;
      if (!accountId) return;
      autoReloadScheduler.ingestTimelineResponse(accountId, {
        status,
        limit,
        remaining,
        reset,
      });
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);
}

/**
 * 公式設定の配布先カラムを選ぶ。投稿（compose）・外部サイト（external）のカラムは、
 * x.com の localStorage / Cookie 書き込みやリロードの対象として不適切なため対象外とする。
 * 休止していないカラムを優先し、すべて休止中なら先頭を返す。
 * 該当アカウントに通常のカラムが無ければ undefined（=どのカラムにも配布しない）。
 */
export function pickOfficialSettingsTargetColumn(
  columns: Column[],
  accountId: string,
): Column | undefined {
  const candidates = columns.filter(
    (c) =>
      c.accountId === accountId && !isComposeColumn(c) && !isExternalColumn(c),
  );
  return candidates.find((c) => !isColumnSuspended(c.id)) ?? candidates[0];
}

/**
 * ポップアップ内「各カラムに適用」ボタンから届いた公式設定スナップショットを受け、
 * 配布元以外の各アカウントの代表カラム（pickOfficialSettingsTargetColumn が選んだ、
 * compose/external を除く通常カラム）へ書き込み、リロードして反映する。対象カラムが
 * 無いアカウント（投稿・外部サイトのカラムしか持たない）には配布しない。配布元アカウント
 * 自身のカラムは、ポップアップと同じ dataDirectory（＝同じIndexedDB）を共有しており
 * 書き込み済みのため、書き込みはせずリロードのみ実行して表示を最新化する（対象カラムが
 * 無ければ配布元も何もしない）。
 *
 * accountId はネイティブ側が送信元のポップアップから解決するが、snapshot は
 * x.com 側スクリプトが送ってくる任意の文字列である。そのため acceptOfficialSettingsReport で
 * 配布元の登録・キー・値の形を検証し、組み立て直した安全な文字列だけを eval_in_webview に渡す
 * （popup_toolbar.ts 側の絞り込みは信用しない）。
 */
export function useOfficialSettingsBroadcast() {
  useEffect(() => {
    const unlisten = listen<{ accountId: string; snapshot: string }>(
      IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED,
      (e) => {
        const { accountId: sourceAccountId } = e.payload;
        const { accounts, columns } = useAppStore.getState();
        const safeSnapshotJson = acceptOfficialSettingsReport(
          e.payload,
          accounts,
        );
        if (safeSnapshotJson === null) return; // 不正な報告は配布しない

        accounts.forEach((account) => {
          const col = pickOfficialSettingsTargetColumn(columns, account.id);
          if (!col) return;

          if (account.id === sourceAccountId) {
            // 配布元は同じ dataDirectory を共有しており書き込み済み。表示だけ最新化する。
            // 休止中なら、開き直したときに最新になる。
            if (isColumnSuspended(col.id)) return;
            autoReloadScheduler.resetColumn(col.id);
            void evalInColumn(col.id, WEBVIEW_SCRIPTS.SCROLL_TOP_AND_RELOAD);
            return;
          }
          const apply = () =>
            evalInColumn(
              col.id,
              WEBVIEW_SCRIPTS.applyOfficialSettingsSnapshot(safeSnapshotJson),
            );
          if (!isColumnSuspended(col.id)) {
            void apply();
            return;
          }
          void wakeColumnAndWaitForPage(col.id).then((opened) =>
            opened ? apply() : undefined,
          );
        });
      },
    );
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);
}

/**
 * 公式設定ポップアップで「各カラムに適用」を一度でも実行していた場合のみ、そのポップアップが
 * 実際に閉じられたタイミングで全カラムを再読み込みする。アカウント切替（内部的な閉じ直し）は
 * Rust側（OFFICIAL_SETTINGS_POPUP_CLOSED の発火条件）で除外済みのため、ここでは
 * 「適用済みフラグ→閉じたら実行してリセット」のみを扱う。
 */
export function useOfficialSettingsPopupReload(
  recreateAllWebviews: () => void | Promise<void>,
) {
  const appliedRef = useRef(false);
  // recreateAllWebviews（useColumns の useCallback）は columns/settings の変化で
  // 参照が変わりうる。effect の依存配列に入れると、参照が変わった瞬間に effect が
  // 再実行され、ローカル状態(applied)が失われてクローズ時のリロードが効かなくなる。
  // そのため最新の関数は ref 経由で読み、effect自体の依存配列は空にする。
  const reloadRef = useRef(recreateAllWebviews);
  reloadRef.current = recreateAllWebviews;

  useEffect(() => {
    const unlistenCaptured = listen<{ accountId: string; snapshot: string }>(
      IPC_EVENTS.WEBVIEW_OFFICIAL_SETTINGS_CAPTURED,
      (e) => {
        const { accounts } = useAppStore.getState();
        // 配布されなかった報告では読み込み直さない
        if (acceptOfficialSettingsReport(e.payload, accounts) === null) return;
        appliedRef.current = true;
      },
    );
    const unlistenClosed = listen(
      IPC_EVENTS.OFFICIAL_SETTINGS_POPUP_CLOSED,
      () => {
        if (!appliedRef.current) return;
        appliedRef.current = false;
        void reloadRef.current();
      },
    );
    return () => {
      unlistenCaptured.then((fn) => fn());
      unlistenClosed.then((fn) => fn());
    };
  }, []);
}
