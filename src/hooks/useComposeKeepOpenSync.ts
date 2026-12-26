// 投稿ウィンドウのピン（投稿後も開いておく）と、アプリの設定を合わせるフック（PC のみ）。
// 設定の保存元はこのウィンドウだけ。ピンの操作は要求として受け取り、値の変化は
// 変わり方（ピン・設定の適用・復元）を問わず投稿ウィンドウへ送る。
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { IPC_COMMANDS, IPC_EVENTS } from "@/constants/ipc";
import { logError } from "@/lib/log";
import { useAppStore } from "@/store/useAppStore";

export function useComposeKeepOpenSync() {
  // 読み込み前は既定値のままなので、送ると保存済みの値と食い違い、保存すると設定が消える
  const active = useAppStore((s) => s.isLoaded && !s.isMobile);
  const composeKeepOpen = useAppStore((s) => s.globalSettings.composeKeepOpen);
  const updateGlobalSettings = useAppStore((s) => s.updateGlobalSettings);

  useEffect(() => {
    if (!active) return;
    const unlisten = listen<boolean>(
      IPC_EVENTS.COMPOSE_KEEP_OPEN_REQUESTED,
      (e) => updateGlobalSettings({ composeKeepOpen: e.payload }),
    );
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [active, updateGlobalSettings]);

  useEffect(() => {
    if (!active) return;
    invoke(IPC_COMMANDS.SYNC_COMPOSE_KEEP_OPEN, {
      enabled: composeKeepOpen,
    }).catch(logError("useComposeKeepOpenSync"));
  }, [active, composeKeepOpen]);
}
