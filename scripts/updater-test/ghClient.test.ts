import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftFetchError } from "./draft.mjs";
import {
  buildDownloadArgs,
  buildListArgs,
  createGhClient,
} from "./ghClient.mjs";

type FakeBehavior = {
  stdout?: (Buffer | string)[];
  stderr?: string;
  code?: number;
  /** spawn の error イベントで返すエラー（gh が見つからない等）。 */
  error?: NodeJS.ErrnoException;
};

/** node:child_process.spawn 互換の偽物。子プロセスは EventEmitter と PassThrough で模擬する。 */
function fakeSpawn(behavior: FakeBehavior) {
  const calls: { command: string; args: string[] }[] = [];
  const spawn = vi.fn((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
      kill: () => void;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();
    setImmediate(() => {
      if (behavior.error) {
        child.emit("error", behavior.error);
        return;
      }
      child.stderr.end(behavior.stderr ?? "");
      for (const chunk of behavior.stdout ?? []) child.stdout.write(chunk);
      child.stdout.end();
      // 実際の gh と同じく、出力を流し終えた後に終了を通知する
      setImmediate(() => child.emit("close", behavior.code ?? 0));
    });
    return child;
  });
  return { spawn, calls };
}

function clientWith(behavior: FakeBehavior, env: Record<string, string> = {}) {
  const fake = fakeSpawn(behavior);
  const client = createGhClient({
    repo: "owner/repo",
    spawn: fake.spawn as never,
    env,
  });
  return { client, ...fake };
}

async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(DraftFetchError);
    return (err as Error).message;
  }
  throw new Error("例外が発生しませんでした");
}

let workDir: string;
beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcx-ghclient-"));
});
afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("gh の引数", () => {
  it("一覧取得は api とエンドポイントだけを渡す", () => {
    expect(buildListArgs("owner/repo")).toEqual([
      "api",
      "repos/owner/repo/releases?per_page=100",
    ]);
  });

  it("ダウンロードは api とバイナリ取得のヘッダとアセットのエンドポイントだけを渡す", () => {
    expect(buildDownloadArgs("owner/repo", 42)).toEqual([
      "api",
      "-H",
      "Accept: application/octet-stream",
      "repos/owner/repo/releases/assets/42",
    ]);
  });
});

describe("gh クライアントのリリース一覧", () => {
  it("gh の標準出力を JSON の配列として返す", async () => {
    const { client, calls } = clientWith({
      stdout: ['[{"id":1,', '"draft":true}]'],
    });

    const releases = await client.listReleases();

    expect(releases).toEqual([{ id: 1, draft: true }]);
    expect(calls).toEqual([
      { command: "gh", args: buildListArgs("owner/repo") },
    ]);
  });

  it("標準出力が JSON として読めないとき失敗する", async () => {
    const { client } = clientWith({ stdout: ["not json"] });

    const message = await messageOf(client.listReleases());

    expect(message).toContain("JSON として読めません");
  });
});

describe("gh クライアントのダウンロード", () => {
  it("標準出力の内容をチャンクをまたいでそのままファイルへ書く", async () => {
    const dest = path.join(workDir, "a.bin");
    const { client, calls } = clientWith({
      stdout: [Buffer.from([0, 1, 2, 255]), Buffer.from([254, 3])],
    });

    await client.downloadAsset(7, dest);

    expect(fs.readFileSync(dest)).toEqual(Buffer.from([0, 1, 2, 255, 254, 3]));
    expect(calls[0].args).toEqual(buildDownloadArgs("owner/repo", 7));
  });

  it("gh が非 0 で終了したときは出力が書かれていても失敗として扱う", async () => {
    const dest = path.join(workDir, "b.bin");
    const { client } = clientWith({
      stdout: ["途中まで"],
      code: 1,
      stderr: "HTTP 500: server error",
    });

    const message = await messageOf(client.downloadAsset(1, dest));

    expect(message).toContain("gh の実行に失敗しました");
    expect(message).toContain("HTTP 500");
  });
});

describe("gh クライアントのエラー分類", () => {
  it.each([
    [
      "一覧取得",
      (c: ReturnType<typeof clientWith>["client"]) => c.listReleases(),
    ],
    [
      "ダウンロード",
      (c: ReturnType<typeof clientWith>["client"]) =>
        c.downloadAsset(1, path.join(workDir, "x.bin")),
    ],
  ])(
    "gh が見つからないとき導入と認証の案内で失敗する（%s）",
    async (_name, run) => {
      const error = Object.assign(new Error("spawn gh ENOENT"), {
        code: "ENOENT",
      });
      const { client } = clientWith({ error });

      const message = await messageOf(run(client));

      expect(message).toContain("gh コマンドが見つかりません");
      expect(message).toContain("gh auth login");
    },
  );

  it.each([
    [
      "gh auth login の案内",
      "To get started with GitHub CLI, please run:  gh auth login",
    ],
    ["authentication の語", "error: authentication required"],
    ["HTTP 401", "gh: Bad credentials (HTTP 401)"],
  ])("stderr に %s を含むとき認証の案内で失敗する", async (_name, stderr) => {
    const { client } = clientWith({ code: 4, stderr });

    const message = await messageOf(client.listReleases());

    expect(message).toBe(
      "gh が GitHub に認証されていません。gh auth login で認証してください",
    );
  });

  it("それ以外の失敗は stderr の先頭 300 文字だけを表示する", async () => {
    const { client } = clientWith({ code: 1, stderr: `X${"a".repeat(1000)}` });

    const message = await messageOf(client.listReleases());

    expect(message).toBe(`gh の実行に失敗しました: X${"a".repeat(299)}`);
  });

  it("stderr に含まれるトークンの値はマスクして表示する", async () => {
    const token = "ghp_dummyTOKENvalue1234567890";
    const { client } = clientWith(
      { code: 1, stderr: `request failed token=${token}` },
      { GH_TOKEN: token },
    );

    const message = await messageOf(client.listReleases());

    expect(message).not.toContain(token);
    expect(message).toContain("***");
  });
});
