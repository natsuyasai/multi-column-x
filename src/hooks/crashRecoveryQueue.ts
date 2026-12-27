// 描画プロセスの異常終了からの作り直しを、1 件ずつ間隔を空けて実行するキュー。
// 複数のカラムが描画プロセスを共有していると一度に落ちるため、同時に作り直すと
// x.com への読み込みが集中する（一斉読み込みの規則に合わせる）。
import { BULK_LOAD_GAP_MS } from "@/lib/autoReloadScheduler";

/**
 * 表示中でないカラムしか待っていないときに、続く通知を待つ時間（ms）。
 * 通知はカラムごとに届くため、先に届いた非表示のカラムを先頭にしないために使う。
 */
const COLLECT_MS = 100;

interface CrashRecoveryQueueDeps {
  /** 作り直しを実行する。失敗の記録も含めて呼び出し側で処理し、例外を投げない */
  run: (columnId: string) => Promise<void>;
  /** 順番が来た時点でまだ作り直しが必要か */
  isNeeded: (columnId: string) => boolean;
  /** 画面に表示されているカラムか */
  isVisible: (columnId: string) => boolean;
  /** 今は作り直しを始めないか。解けたら resume を呼ぶ */
  isPaused: () => boolean;
}

export interface CrashRecoveryQueue {
  enqueue: (columnId: string) => void;
  has: (columnId: string) => boolean;
  remove: (columnId: string) => void;
  resume: () => void;
  dispose: () => void;
}

export function createCrashRecoveryQueue({
  run,
  isNeeded,
  isVisible,
  isPaused,
}: CrashRecoveryQueueDeps): CrashRecoveryQueue {
  const waiting = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let disposed = false;
  let lastStartedAt: number | null = null;

  const startNext = (collected: boolean): void => {
    clearTimeout(timer);
    if (disposed || running || isPaused()) return;
    for (const id of [...waiting]) {
      if (!isNeeded(id)) waiting.delete(id);
    }
    const ids = [...waiting];
    if (ids.length === 0) return;

    // 端末の時計が戻っても待ちすぎないよう、待ち時間は間隔までに抑える
    const gap =
      lastStartedAt === null
        ? 0
        : Math.min(
            lastStartedAt + BULK_LOAD_GAP_MS - Date.now(),
            BULK_LOAD_GAP_MS,
          );
    const visible = ids.find(isVisible);
    const wait = Math.max(gap, visible || collected ? 0 : COLLECT_MS);
    if (wait > 0) {
      timer = setTimeout(() => startNext(true), wait);
      return;
    }

    const next = visible ?? ids[0];
    waiting.delete(next);
    lastStartedAt = Date.now();
    running = true;
    void run(next).finally(() => {
      running = false;
      startNext(true);
    });
  };

  return {
    enqueue: (columnId) => {
      waiting.add(columnId);
      startNext(false);
    },
    has: (columnId) => waiting.has(columnId),
    remove: (columnId) => void waiting.delete(columnId),
    resume: () => startNext(false),
    dispose: () => {
      disposed = true;
      clearTimeout(timer);
      waiting.clear();
    },
  };
}
