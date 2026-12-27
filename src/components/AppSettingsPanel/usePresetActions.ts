import { useEffect, useRef, useState } from "react";
import { logError } from "@/lib/log";
import { useAppStore } from "@/store/useAppStore";

/**
 * プリセットの操作と、読み込み中の状態。カテゴリを切り替えても失われないようパネルで持つ。
 * ストア全体を購読すると未読数などの更新のたびにパネル全体が再描画されるため、操作だけを取り出す。
 */
export function usePresetActions(
  onLoadPreset: (id: string) => Promise<void>,
  onClose: () => void,
) {
  const savePreset = useAppStore((s) => s.savePreset);
  const deletePreset = useAppStore((s) => s.deletePreset);
  const [presetLoading, setPresetLoading] = useState(false);
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  // WebView の作り直し完了を待ってから閉じる。開いている間に作り直すと退避状態のまま構築され、
  // 閉じた瞬間に App 側の anyDialogOpen effect が通常座標へ再表示する。
  // 待つ間に利用者が閉じたら何もしない（開き直した別の設定画面を閉じてしまうため）。
  const loadPreset = async (id: string) => {
    setPresetLoading(true);
    try {
      await onLoadPreset(id);
      if (openRef.current) onClose();
    } catch (e) {
      logError("loadPreset")(e);
    } finally {
      setPresetLoading(false);
    }
  };

  return { savePreset, deletePreset, loadPreset, presetLoading };
}
