// compose_autoclose_logic.ts
/// <reference path="./types.d.ts" />
//
// 投稿ウィンドウを送信の後に自動で閉じるかの判断。時計と副作用は引数で受ける。
// compose_window のエントリからだけ import する（他のエントリから import すると共有チャンクが生じる）。
// ビルド後はトップレベルに展開されて他のスクリプトと連結されるため、名前に ComposeSend /
// ComposeAutoClose を含めて衝突を防ぐ。

// 送信の通信名（新旧の画面の投稿と予約投稿）。下書きの保存などを含めないよう完全一致で見る
const COMPOSE_SEND_NAMES = new Set([
  "CreateTweet",
  "CreateScheduledTweet",
  "scheduleTweetCreateMutation",
]);
const COMPOSE_SEND_HOSTS = ["x.com", "twitter.com"];
export const COMPOSE_AUTO_CLOSE_DELAY_MS = 1000;

export function isComposeSendUrl(url: string, base: string): boolean {
  try {
    const { hostname, pathname } = new URL(url, base);
    const isXHost = COMPOSE_SEND_HOSTS.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );
    return (
      isXHost &&
      COMPOSE_SEND_NAMES.has(pathname.slice(pathname.lastIndexOf("/") + 1))
    );
  } catch {
    return false;
  }
}

export interface ComposeAutoCloseDeps {
  keepOpen: () => boolean;
  composerState: () => McxComposerState;
  close: () => void;
  /** delayMs 後に callback を呼び、取り消す関数を返す */
  schedule: (callback: () => void, delayMs: number) => () => void;
}

export interface ComposeAutoClose {
  sendStarted: () => void;
  /** 成功・失敗・中断のどれでも呼ぶ（結果は投稿欄の状態で判断する） */
  sendFinished: () => void;
  windowHidden: () => void;
}

export function createComposeAutoClose(
  deps: ComposeAutoCloseDeps,
): ComposeAutoClose {
  let inFlight = 0;
  let cancelTimer: (() => void) | null = null;
  // 手動で閉じた後は、開き直しても次の送信まで自動で閉じない
  let suppressed = false;

  function cancel(): void {
    cancelTimer?.();
    cancelTimer = null;
  }

  function judge(): void {
    cancelTimer = null;
    // ピンと投稿欄は、待った後の値を見る
    if (suppressed || deps.keepOpen()) return;
    if (deps.composerState() === "empty") deps.close();
  }

  return {
    sendStarted() {
      inFlight++;
      suppressed = false;
      cancel();
    },
    sendFinished() {
      inFlight = Math.max(0, inFlight - 1);
      if (inFlight > 0) return;
      cancel();
      cancelTimer = deps.schedule(judge, COMPOSE_AUTO_CLOSE_DELAY_MS);
    },
    windowHidden() {
      // 非表示の間はタイマーが遅れて発火しうるため、取り消しに加えて抑止する
      suppressed = true;
      cancel();
    },
  };
}
