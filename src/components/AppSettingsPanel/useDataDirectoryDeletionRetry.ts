import { useState } from "react";

export type DataDirectoryDeletionRetryResult = "idle" | "success" | "remaining";

/**
 * データフォルダ削除予定の再試行ボタン用の状態（実行中・結果・残り件数）と実行ハンドラ。
 * onRetry が reject した場合も実行中フラグは必ず戻す（エラーは呼び出し元へ伝播する）。
 */
export function useDataDirectoryDeletionRetry(
  onRetry: () => Promise<{ remaining: number }>,
) {
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] =
    useState<DataDirectoryDeletionRetryResult>("idle");
  const [remainingCount, setRemainingCount] = useState(0);

  const retry = async () => {
    setRetrying(true);
    try {
      const { remaining } = await onRetry();
      setRemainingCount(remaining);
      setResult(remaining === 0 ? "success" : "remaining");
    } finally {
      setRetrying(false);
    }
  };

  return { retrying, result, remainingCount, retry };
}
