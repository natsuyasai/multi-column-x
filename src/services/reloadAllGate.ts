import { RELOAD_ALL_COOLDOWN_MS } from "@/lib/autoReloadScheduler";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";

let cooldownTimer: ReturnType<typeof setTimeout> | null = null;

function clearCooldownTimer(): void {
  if (cooldownTimer === null) return;
  clearTimeout(cooldownTimer);
  cooldownTimer = null;
}

/** 揺らぎありの全カラム更新の受付。実行中と、完了後 RELOAD_ALL_COOLDOWN_MS は受け付けない。 */
export function tryBeginReloadAll(): boolean {
  const { reloadAllPhase, setReloadAllPhase } = useAutoReloadStore.getState();
  if (reloadAllPhase !== "idle") return false;
  setReloadAllPhase("running");
  return true;
}

/** 完了（成功・失敗・例外のいずれでも finally で呼ぶ）。完了後は一定時間受け付けない。 */
export function endReloadAll(): void {
  const { setReloadAllPhase } = useAutoReloadStore.getState();
  setReloadAllPhase("cooldown");
  clearCooldownTimer();
  cooldownTimer = setTimeout(() => {
    cooldownTimer = null;
    setReloadAllPhase("idle");
  }, RELOAD_ALL_COOLDOWN_MS);
}

export function resetReloadAllGateForTests(): void {
  clearCooldownTimer();
  useAutoReloadStore.getState().setReloadAllPhase("idle");
}
