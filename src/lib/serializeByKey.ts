// src/lib/serializeByKey.ts
// 非同期処理をキーごとに 1 件ずつ、要求された順に実行する。

/** 同じキーの前の処理の完了（失敗を含む）を待ってから task を実行する。待つものが無ければその場で始める */
export type SerializedByKey = <T>(
  key: string,
  task: () => Promise<T>,
) => Promise<T>;

/** task の中から同じキーで呼ぶと自分の完了を待って止まるため、入れ子にしないこと */
export function serializeByKey(): SerializedByKey {
  const tails = new Map<string, Promise<void>>();
  return (key, task) => {
    const previous = tails.get(key);
    const result = previous ? previous.then(task) : task();
    const tail = result
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
    tails.set(key, tail);
    return result;
  };
}
