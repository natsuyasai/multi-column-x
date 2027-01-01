// src/hooks/useColumnCrashRecovery.ts
// カラム WebView の描画プロセス異常終了（column-webview-crashed）からの自動復旧
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { IPC_EVENTS } from "../constants/ipc";
import { subscribeColumnBuild } from "../lib/columnBuildRegistry";
import { isClosedBySuspension } from "../lib/columnSuspend";
import { logError } from "../lib/log";
import { isColumnLost, markColumnLost } from "../lib/lostColumnRegistry";
import { useAppStore } from "../store/useAppStore";
import { useAutoReloadStore } from "../store/useAutoReloadStore";
import { useColumnSuspendStore } from "../store/useColumnSuspendStore";
import { createCrashRecoveryQueue } from "./crashRecoveryQueue";

/**
 * 同一カラムのクラッシュ再生成を抑制するクールダウン（ms）。
 * 起動直後に必ずクラッシュするページなどで、再生成→クラッシュの無限ループに
 * 陥らないようにするためのガード。
 */
const CRASH_RECOVERY_COOLDOWN_MS = 5000;

/**
 * 同一カラムを自動再生成する連続試行の上限。これを超えたら自動復旧を諦め手動再読込に委ねる。
 */
const MAX_CRASH_RECOVERY_ATTEMPTS = 3;

/**
 * 直近再生成からこの時間以上安定して稼働していたら、次のクラッシュは新規事象として
 * 試行回数をリセットする（スリープ復帰など）。
 */
const CRASH_RECOVERY_STABILITY_RESET_MS = 60000;

interface CrashRecoveryRecord {
  attempts: number;
  lastRecreatedAt: number;
}

/** 画面に表示されているカラムか（表示中の集合が不明なら全カラムを表示中とみなす） */
function isColumnVisible(columnId: string): boolean {
  return useAutoReloadStore.getState().visibleColumnIds?.has(columnId) ?? true;
}

/** Android で背面にいるか。裏で作り直すとメモリ不足で再び落ち、試行の上限を使い切る */
function isMobileInBackground(): boolean {
  return (
    useAppStore.getState().isMobile && document.visibilityState === "hidden"
  );
}

/**
 * カラム WebView の描画プロセスの異常終了（Linux の WebProcess クラッシュ、Windows の
 * WebView2 のプロセス終了、Android のレンダラー死亡）を検知して当該カラムを再生成する。
 * Rust が emit する column-webview-crashed を listen する。
 * 作り直しはキューに入れ、表示中のカラムから 1 件ずつ間隔を空けて行う。
 *
 * 連続再生成には上限（MAX_CRASH_RECOVERY_ATTEMPTS）を設け、上限到達後は自動復旧を諦める。
 * 最後の再生成から CRASH_RECOVERY_STABILITY_RESET_MS 以上安定していた場合は、
 * 新規のクラッシュ事象とみなして試行回数をリセットする（バックオフからの復帰）。
 *
 * Android では落ちた WebView をネイティブ側で破棄済みのため、クールダウン中の通知を捨てると
 * カラムが消えたままになる。通知時に「WebView を失った」記録を残し、クールダウンが明けた時点で
 * 1 回だけ作り直す（アプリがバックグラウンドなら前面に戻るまで待つ）。デスクトップはクールダウン中の
 * 通知を無視する。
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

  useEffect(() => {
    recreateRef.current = recreateColumnWebview;
  }, [recreateColumnWebview]);

  useEffect(() => {
    const records = recordsRef.current;
    const timers = timersRef.current;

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

    const recreateNow = async (columnId: string) => {
      const now = Date.now();
      const next = records[columnId] ?? { attempts: 0, lastRecreatedAt: now };
      next.attempts += 1;
      next.lastRecreatedAt = now;
      records[columnId] = next;
      try {
        await recreateRef.current(columnId);
      } catch (e) {
        logError("useColumnCrashRecovery:recreate")(e);
      }
    };

    const queue = createCrashRecoveryQueue({
      run: recreateNow,
      // 手動の作り直し・削除で、失われた記録が消えていれば作り直さない
      isNeeded: (columnId) =>
        !useAppStore.getState().isMobile || isColumnLost(columnId),
      isVisible: isColumnVisible,
      isPaused: isMobileInBackground,
    });
    // デスクトップには失われた記録が無いため、作り直し・削除の通知で順番待ちから外す
    const unsubscribeBuild = subscribeColumnBuild(({ columnId }) => {
      if (!useAppStore.getState().isMobile) queue.remove(columnId);
    });
    document.addEventListener("visibilitychange", queue.resume);

    const cancelReservation = (columnId: string) => {
      clearTimeout(timers.get(columnId));
      timers.delete(columnId);
    };

    const unlisten = listen<string>(IPC_EVENTS.COLUMN_WEBVIEW_CRASHED, (e) => {
      const columnId = e.payload;
      // 休止の直後に遅れて届いた通知では開き直さない
      const suspendState = useColumnSuspendStore.getState().states[columnId];
      if (isClosedBySuspension(suspendState)) return;
      const now = Date.now();
      const isMobile = useAppStore.getState().isMobile;
      if (isMobile) markColumnLost(columnId);
      if (queue.has(columnId)) return;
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
          if (!timers.has(columnId)) {
            timers.set(
              columnId,
              setTimeout(() => {
                timers.delete(columnId);
                queue.enqueue(columnId);
              }, CRASH_RECOVERY_COOLDOWN_MS - elapsed),
            );
          }
          return;
        }
      }

      cancelReservation(columnId);
      queue.enqueue(columnId);
    });
    return () => {
      unlisten.then((fn) => fn());
      document.removeEventListener("visibilitychange", queue.resume);
      unsubscribeBuild();
      queue.dispose();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
}
