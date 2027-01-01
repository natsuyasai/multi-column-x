import { useCallback, useState } from "react";
import { toErrorInfo, type AppErrorInfo } from "@/lib/appError";
import { logError } from "@/lib/log";
import { requestAppRelaunch } from "@/services/relaunch";
import { useAppStore } from "@/store/useAppStore";

/** 「今すぐ再起動」の失敗内容。Rust 由来の AppError はコードのまま保持し、表示時に翻訳する */
export type AppRelaunchError = AppErrorInfo | string;

/** 「今すぐ再起動」の操作と失敗の保持 */
export function useAppRelaunch() {
  const [relaunchError, setRelaunchError] = useState<AppRelaunchError | null>(
    null,
  );
  const relaunchApp = useCallback(() => {
    // 押し直したときは結果が出るまで前回の失敗を出さない
    setRelaunchError(null);
    // 適用した直後の保存が終わる前に終了すると、変更した設定が残らない
    useAppStore
      .getState()
      .flushPendingSaves()
      .then(requestAppRelaunch)
      .catch((e: unknown) => {
        setRelaunchError(toErrorInfo(e));
        logError("useAppRelaunch")(e);
      });
  }, []);
  return { relaunchError, relaunchApp };
}
