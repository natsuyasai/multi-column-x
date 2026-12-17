import {
  useAutoReloadStore,
  type AutoReloadPause,
} from "@/store/useAutoReloadStore";

interface UseAutoReloadOptions {
  columnId: string;
  enabled: boolean;
  intervalSec: number;
}

interface UseAutoReloadResult {
  /** 次の自動更新までの秒数。null = 自動更新無効。時刻を過ぎた後は 0 */
  remaining: number | null;
  /** 見送り・自動停止で止まっている間だけ非 null */
  pause: AutoReloadPause | null;
  /** 順番待ち中（一時停止中は false） */
  queued: boolean;
}

/** スケジューラ（services/autoReloadScheduler）が出力した表示用状態を購読する。タイマーは持たない */
export function useAutoReload({
  columnId,
  enabled,
  intervalSec,
}: UseAutoReloadOptions): UseAutoReloadResult {
  const view = useAutoReloadStore((s) => s.view[columnId]);
  if (!enabled || intervalSec <= 0 || !view) {
    return { remaining: null, pause: null, queued: false };
  }
  return { remaining: view.remaining, pause: view.pause, queued: view.queued };
}
