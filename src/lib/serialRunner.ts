export interface SerialRunnerDeps {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * items を 1 件ずつ順に実行する。次の開始は「前の開始から gapMs 後」と「前の完了」の遅い方。
 * 1 件の失敗は握りつぶさず task 側で処理する（呼び出し側が catch を付ける）。
 */
export async function runSeriallyWithInterval<T>(
  items: readonly T[],
  /** `false` を返すと「実際には何も実行しなかった」とみなし、次の件は待たずに開始する */
  task: (item: T, index: number) => Promise<void | false>,
  gapMs: number,
  deps: SerialRunnerDeps = {},
): Promise<void> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  let lastStartAt: number | null = null;
  for (const [index, item] of items.entries()) {
    if (lastStartAt !== null) {
      const wait = lastStartAt + gapMs - now();
      if (wait > 0) await sleep(wait);
    }
    const startedAt = now();
    const result = await task(item, index);
    lastStartAt = result === false ? null : startedAt;
  }
}
