// 全カラムの作り直し（起動時の復元を含む）を 1 つずつ実行するためのキュー。
// カラムは 1 秒間隔で 1 件ずつ作るため、作り終える前に次の作り直しが要求される。並走させると、
// 古い処理が破棄の後に古い定義で作り、新しい処理の作成が「既にある」で空振りする。
// WebView はアプリに 1 組しか無いので、状態はモジュールで 1 つだけ持つ。

interface RebuildQueue {
  tail: Promise<void>;
  requested: number;
  running: number;
  unfinished: number;
}

function createQueue(): RebuildQueue {
  return { tail: Promise.resolve(), requested: 0, running: 0, unfinished: 0 };
}

let queue = createQueue();

const startListeners = new Set<() => void>();

/** 作り直しが始まる通知を購読する。解除関数を返す */
export function subscribeColumnRebuildStart(listener: () => void): () => void {
  startListeners.add(listener);
  return () => {
    startListeners.delete(listener);
  };
}

/** 実行中か順番待ちの作り直しがあるか */
export function isColumnRebuildRunning(): boolean {
  return queue.unfinished > 0;
}

/**
 * 前の作り直しの完了（失敗を含む）を待ってから task を実行する。
 * 待つものが無ければその場で始める（起動時の復元は、同じ effect の並びで走る再配置より先に
 * 「復元中」の印を付ける必要があるため）。
 * task の中から呼ぶと自分の完了を待って止まるため、入れ子にしないこと。
 */
export function enqueueColumnRebuild(task: () => Promise<void>): Promise<void> {
  const current = queue;
  const id = ++current.requested;
  const run = async () => {
    current.running = id;
    startListeners.forEach((listener) => listener());
    await task();
  };
  const result = current.unfinished === 0 ? run() : current.tail.then(run);
  current.unfinished += 1;
  current.tail = result
    .catch(() => {})
    .then(() => {
      current.unfinished -= 1;
    });
  return result;
}

/**
 * 実行中の作り直しより新しい要求が来ているか。true なら残りのカラムを作っても
 * 次の作り直しですぐ破棄されるため、作成を打ち切ってよい。
 */
export function isColumnRebuildSuperseded(): boolean {
  return queue.running !== queue.requested;
}

/** 要求済みの作り直しがすべて終わるまで待つ（待つ間に増えた分も含む） */
export async function waitForColumnRebuilds(): Promise<void> {
  const current = queue;
  let awaited: Promise<void>;
  do {
    awaited = current.tail;
    await awaited;
  } while (awaited !== current.tail);
}

/** テスト用: 終わっていない作り直しを忘れて初期状態に戻す */
export function resetColumnRebuildQueue(): void {
  queue = createQueue();
}
