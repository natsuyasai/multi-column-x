import { useCallback, useEffect, useRef, useState } from "react";
import {
  canShowVideoNotifications,
  openNotificationSettings,
} from "@/services/videoNotifications";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";

/** 通知がオフのときの案内の状態と操作 */
export interface VideoNotificationGuide {
  /** 動画ダウンロードの通知を表示できない（案内を出す）。確認できなかったときは false */
  blocked: boolean;
  /** 端末の通知の設定画面を開けなかった */
  openFailed: boolean;
  openSettings: () => void;
}

/**
 * 動画ダウンロードの通知を表示できるかを確認し、案内の状態にする（Android のみ。`enabled` が false なら問い合わせない）。
 * 端末の設定から戻った（アプリが前面に戻った）ときは、`useAutoReloadStore` の最小化の解除で検知して確認し直す
 * （`window.__mcxSetAppForeground` はここで上書きしない。自動更新の入力を兼ねているため）。
 * 確認に失敗したときは「オフ」と扱わず、案内を出さない。
 */
export function useVideoNotificationGuide(
  enabled: boolean,
): VideoNotificationGuide {
  const foreground = useAutoReloadStore((s) => !s.activity.minimized);
  const [blocked, setBlocked] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !foreground) return;
    // 再確認で先の問い合わせの結果が後から届いても、新しい結果を上書きしない
    let current = true;
    canShowVideoNotifications()
      .then((canShow) => {
        if (!current) return;
        setBlocked(!canShow);
        if (canShow) setOpenFailed(false);
      })
      .catch(() => {
        if (current) setBlocked(false);
      });
    return () => {
      current = false;
    };
  }, [enabled, foreground]);

  const openSettings = useCallback(() => {
    setOpenFailed(false);
    openNotificationSettings().catch(() => {
      if (mounted.current) setOpenFailed(true);
    });
  }, []);

  return { blocked, openFailed, openSettings };
}
