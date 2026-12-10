// src/hooks/useColumnCrashRecovery.ts
// カラム WebView の描画プロセス異常終了（column-webview-crashed）からの自動復旧
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { IPC_EVENTS } from "../constants/ipc";
import { logError } from "../lib/log";
import { isColumnLost, markColumnLost } from "../lib/lostColumnRegistry";
import { useAppStore } from "../store/useAppStore";

/**
 * 同一カラムのクラッシュ再生成を抑制するクールダウン（ms）。
 * 起動直後に必ずクラッシュするページなどで、再生成→クラッシュの無限ループに
 * 陥らないようにするためのガード。
 */
export const CRASH_RECOVERY_COOLDOWN_MS = 5000;

/**
 * 同一カラムを自動再生成する連続試行の上限。これを超えたら自動復旧を諦め手動再読込に委ねる。
 */
export const MAX_CRASH_RECOVERY_ATTEMPTS = 3;

/**
 * 直近再生成からこの時間以上安定して稼働していたら、次のクラッシュは新規事象として
 * 試行回数をリセットする（スリープ復帰など）。
 */
export const CRASH_RECOVERY_STABILITY_RESET_MS = 60000;

interface CrashRecoveryRecord {
  attempts: number;
  lastRecreatedAt: number;
}

/**
 * カラム WebView の描画プロセスの異常終了（Linux の WebProcess クラッシュ、Android の
 * レンダラー死亡）を検知して当該カラムを再生成する。
 * Rust が emit する column-webview-crashed を listen する。
 *
 * 連続再生成には上限（MAX_CRASH_RECOVERY_ATTEMPTS）を設け、上限到達後は自動復旧を諦める。
 * 最後の再生成から CRASH_RECOVERY_STABILITY_RESET_MS 以上安定していた場合は、
 * 新規のクラッシュ事象とみなして試行回数をリセットする（バックオフからの復帰）。
 *
 * Android では落ちた WebView をネイティブ側で破棄済みのため、クールダウン中の通知を捨てると
 * カラムが消えたままになる。通知時に「WebView を失った」記録を残し、クールダウンが明けた時点で
 * 1 回だけ作り直す（アプリがバックグラウンドなら前面に戻るまで待つ）。Linux はクールダウン中の
 * 通知を従来どおり無視する。
 *
 * 試行回数・最新の再生成関数・予約は ref に持ち、listen は mount 時の 1 回だけにする
 * （依存で張り直すと回数が消え、その間の通知も失われる）。
 */
export function useColumnCrashRecovery(
  recreateColumnWebview: (columnId: string) => void | Promise<void>,
) {
  const recreateRef = useRef(recreateColumnWebview);
  const recordsRef = useRef<Record<string, CrashRecoveryRecord>>({});
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const waitingVisibleRef = useRef(new Set<string>());

  useEffect(() => {
    recreateRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  useEffect(() => {
    const records = recordsRef.current;
    const timers = timersRef.current;
    const waitingVisible = waitingVisibleRef.current;

    /** 安定稼働後の試行回数リセットを行い、上限に達していれば true を返す */
    const reachedLimit = (
      columnId: string,
      record: CrashRecoveryRecord,
      now: number,
    ): boolean => {
      if (now - record.lastRecreatedAt >= CRASH_RECOVERY_STABILITY_RESET_MS) {
        record.attempts = 0;
      }
      if (record.attempts < MAX_CRASH_RECOVERY_ATTEMPTS) return false;
      logError("useColumnCrashRecovery")(
        new Error(
          `column ${columnId} crashed ${record.attempts} times consecutively; giving up auto-recovery until it stabilizes`,
        ),
      );
      return true;
    };

    const recreateNow = (columnId: string, now: number) => {
      const next = records[columnId] ?? { attempts: 0, lastRecreatedAt: now };
      next.attempts += 1;
      next.lastRecreatedAt = now;
      records[columnId] = next;
      void recreateRef.current(columnId);
    };

    const cancelReservation = (columnId: string) => {
      const timer = timers.get(columnId);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(columnId);
      waitingVisible.delete(columnId);
    };

    // 予約の実行。手動の作り直し・削除で失われた記録が消えていれば何もしない
    const runReserved = (columnId: string) => {
      waitingVisible.delete(columnId);
      if (!isColumnLost(columnId)) return;
      const now = Date.now();
      const record = records[columnId];
      if (record && reachedLimit(columnId, record, now)) return;
      recreateNow(columnId, now);
    };

    const onTimer = (columnId: string) => {
      timers.delete(columnId);
      if (!isColumnLost(columnId)) return;
      if (document.visibilityState === "hidden") {
        waitingVisible.add(columnId);
        return;
      }
      runReserved(columnId);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") return;
      for (const columnId of [...waitingVisible]) {
        runReserved(columnId);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const unlisten = listen<string>(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED, (e) => {
      const columnId = e.payload;
      const now = Date.now();
      const isMobile = useAppStore.getState().isMobile;
      if (isMobile) markColumnLost(columnId);
      const record = records[columnId];

      if (record !== undefined) {
        const elapsed = now - record.lastRecreatedAt;
        const inCooldown = elapsed < CRASH_RECOVERY_COOLDOWN_MS;
        if (inCooldown && !isMobile) {
          return;
        }
        if (reachedLimit(columnId, record, now)) {
          return;
        }
        if (inCooldown) {
          if (!timers.has(columnId) && !waitingVisible.has(columnId)) {
            timers.set(
              columnId,
              setTimeout(
                () => onTimer(columnId),
                CRASH_RECOVERY_COOLDOWN_MS - elapsed,
              ),
            );
          }
          return;
        }
      }

      cancelReservation(columnId);
      recreateNow(columnId, now);
    });
    return () => {
      unlisten.then((fn) => fn());
      document.removeEventListener("visibilitychange", onVisibilityChange);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      waitingVisible.clear();
    };
  }, []);
}
