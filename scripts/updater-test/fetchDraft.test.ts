import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftFetchError } from "./draft.mjs";
import { fetchDraft } from "./fetchDraft.mjs";
import { createGhClient } from "./ghClient.mjs";

const REPO = "owner/repo";
const TOKEN = "ghp_dummyTOKENvalue1234567890";

const sha256 = (data: Buffer) =>
  crypto.createHash("sha256").update(data).digest("hex");

type FakeAsset = {
  id: number;
  name: string;
  state: string;
  digest: string | null;
};

/** 下書き 1 件分の偽 GitHub（リリース一覧とアセットの中身）。 */
function buildGithub(overrides: { apkBytes?: Buffer } = {}) {
  const exe = Buffer.from("WINDOWS-INSTALLER-BYTES");
  const appImage = Buffer.from("LINUX-APPIMAGE-BYTES");
  const apk = overrides.apkBytes ?? crypto.randomBytes(2048);
  const latest = Buffer.from(
    JSON.stringify({
      version: "0.9.3",
      notes: "更新情報のノート",
      pub_date: "2026-12-10T00:00:00Z",
      platforms: {
        "windows-x86_64": {
          signature: "SIG-WIN",
          url: "https://example.invalid/win",
        },
        "linux-x86_64": {
          signature: "SIG-LINUX",
          url: "https://example.invalid/linux",
        },
      },
    }),
  );
  const contents: [number, string, Buffer][] = [
    [1, "MultiColumnX_0.9.3_x64-setup.exe", exe],
    [2, "MultiColumnX_0.9.3_x64-setup.exe.sig", Buffer.from("SIG-WIN\n")],
    [3, "MultiColumnX_0.9.3_amd64.AppImage", appImage],
    [4, "MultiColumnX_0.9.3_amd64.AppImage.sig", Buffer.from("SIG-LINUX\n")],
    [7, "MultiColumnX_0.9.3_universal.apk", apk],
    [9, "latest.json", latest],
  ];
  const files = new Map<number, Buffer>();
  const assets: FakeAsset[] = contents.map(([id, name, data]) => {
    files.set(id, data);
    return {
      id,
      name,
      state: "uploaded",
      digest: `sha256:${sha256(data)}`,
    };
  });
  const releases = [
    {
      id: 12,
      name: "MultiColumnX v0.9.3-temp-5",
      draft: true,
      created_at: "2026-12-10T00:00:00Z",
      published_at: null,
      body: "テスト本文",
      assets,
    },
  ];
  return { releases, files, apk };
}

type Github = ReturnType<typeof buildGithub>;

/** fetchDraft に直接渡す偽クライアント。failOnDownload 番目（1 始まり）のダウンロードで例外を投げる。 */
function fakeClient(github: Github, opts: { failOnDownload?: number } = {}) {
  let count = 0;
  return {
    listReleases: async () => github.releases,
    downloadAsset: async (assetId: number, destPath: string) => {
      count += 1;
      if (count === opts.failOnDownload) {
        throw new DraftFetchError("ダウンロードに失敗しました（偽）");
      }
      fs.writeFileSync(destPath, github.files.get(assetId) as Buffer);
    },
  };
}

type SpawnCall = { command: string; args: string[] };

/**
 * gh の偽物（spawn 互換）。一覧とダウンロードの引数を解釈して偽 GitHub の内容を返す。
 * 子プロセスは EventEmitter と PassThrough で模擬する。
 */
function fakeGhSpawn(
  github: Github,
  behavior: {
    error?: NodeJS.ErrnoException;
    failure?: { code: number; stderr: string };
    stderrOnSuccess?: string;
  } = {},
) {
  const calls: SpawnCall[] = [];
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
      if (behavior.failure) {
        child.stderr.end(behavior.failure.stderr);
        child.stdout.end();
        setImmediate(() => child.emit("close", behavior.failure?.code));
        return;
      }
      child.stderr.end(behavior.stderrOnSuccess ?? "");
      const endpoint = args[args.length - 1];
      const assetId = /releases\/assets\/(\d+)$/.exec(endpoint)?.[1];
      if (assetId) {
        child.stdout.write(github.files.get(Number(assetId)) as Buffer);
      } else {
        child.stdout.write(JSON.stringify(github.releases));
      }
      child.stdout.end();
      setImmediate(() => child.emit("close", 0));
    });
    return child;
  });
  return { spawn, calls };
}

function ghClientOf(
  spawn: ReturnType<typeof fakeGhSpawn>["spawn"],
  env: Record<string, string> = {},
) {
  return createGhClient({ repo: REPO, spawn: spawn as never, env });
}

function listFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFilesRecursive(p) : [p];
  });
}

let root: string;
let workDir: { artifactsDir: string; stagingDir: string; backupDir: string };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mcx-fetchdraft-"));
  workDir = {
    artifactsDir: path.join(root, "artifacts"),
    stagingDir: path.join(root, "draft-staging"),
    backupDir: path.join(root, "artifacts.bak"),
  };
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** 以前の配信対象（従来形式）を作業フォルダに置く。 */
function seedPreviousArtifacts() {
  fs.mkdirSync(workDir.artifactsDir, { recursive: true });
  fs.writeFileSync(
    path.join(workDir.artifactsDir, "old_0.9.0_x64-setup.exe"),
    "OLD-EXE",
  );
  fs.writeFileSync(
    path.join(workDir.artifactsDir, "old_0.9.0_x64-setup.exe.sig"),
    "OLD-SIG",
  );
  fs.writeFileSync(
    path.join(workDir.artifactsDir, "release.json"),
    JSON.stringify({
      version: "0.9.0",
      notes: "従来の新版",
      windows: {
        file: "old_0.9.0_x64-setup.exe",
        sig: "old_0.9.0_x64-setup.exe.sig",
      },
    }),
  );
}

function snapshotArtifacts() {
  return Object.fromEntries(
    listFilesRecursive(workDir.artifactsDir).map((p) => [
      path.relative(workDir.artifactsDir, p),
      fs.readFileSync(p).toString("base64"),
    ]),
  );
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

describe("下書きの取得（配信対象への取り込み）", () => {
  it("ダウンロードした成果物がハッシュ値と一致するとき配信対象に取り込まれる", async () => {
    const github = buildGithub();

    const { releaseJson } = await fetchDraft({
      client: fakeClient(github),
      workDir,
    });

    const names = fs.readdirSync(workDir.artifactsDir).sort();
    expect(names).toEqual(
      [
        "MultiColumnX_0.9.3_amd64.AppImage",
        "MultiColumnX_0.9.3_amd64.AppImage.sig",
        "MultiColumnX_0.9.3_universal.apk",
        "MultiColumnX_0.9.3_x64-setup.exe",
        "MultiColumnX_0.9.3_x64-setup.exe.sig",
        "release.json",
      ].sort(),
    );
    const written = JSON.parse(
      fs.readFileSync(path.join(workDir.artifactsDir, "release.json"), "utf8"),
    );
    expect(written).toEqual(releaseJson);
    expect(written.source).toBe("draft");
    expect(written.draftId).toBe(12);
    expect(written.version).toBe("0.9.3");
    expect(written.windows).toEqual({
      file: "MultiColumnX_0.9.3_x64-setup.exe",
      sig: "MultiColumnX_0.9.3_x64-setup.exe.sig",
    });
    expect(written.apk.sha256).toBe(
      sha256(
        fs.readFileSync(
          path.join(workDir.artifactsDir, "MultiColumnX_0.9.3_universal.apk"),
        ),
      ),
    );
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
    expect(fs.existsSync(workDir.backupDir)).toBe(false);
  });

  it("取得が途中で失敗したとき以前の配信対象は変更されない", async () => {
    seedPreviousArtifacts();
    const before = snapshotArtifacts();

    const message = await messageOf(
      fetchDraft({
        client: fakeClient(buildGithub(), { failOnDownload: 2 }),
        workDir,
      }),
    );

    expect(message).toContain("ダウンロードに失敗しました");
    expect(snapshotArtifacts()).toEqual(before);
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
  });

  it("ダウンロード内容のハッシュ値が GitHub のものと異なるとき失敗し配信対象は変更されない", async () => {
    seedPreviousArtifacts();
    const before = snapshotArtifacts();
    const github = buildGithub();
    // GitHub が示すハッシュ値と実際の内容が食い違う状態にする（Windows のインストーラ）
    github.files.set(1, Buffer.from("TAMPERED-INSTALLER"));

    const message = await messageOf(
      fetchDraft({ client: fakeClient(github), workDir }),
    );

    expect(message).toContain("MultiColumnX_0.9.3_x64-setup.exe");
    expect(message).toContain("ハッシュ値");
    expect(snapshotArtifacts()).toEqual(before);
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
  });

  it("署名ファイルの内容が更新情報ファイルの署名と一致しないとき失敗し配信対象は変更されない", async () => {
    const github = buildGithub();
    const wrongSig = Buffer.from("SIG-OTHER\n");
    github.files.set(2, wrongSig);
    const sigAsset = github.releases[0].assets.find((a) => a.id === 2);
    if (sigAsset) sigAsset.digest = `sha256:${sha256(wrongSig)}`;
    seedPreviousArtifacts();

    await expect(
      fetchDraft({ client: fakeClient(github), workDir }),
    ).rejects.toThrow(/windows-x86_64.*一致しません/);

    expect(
      fs.readFileSync(
        path.join(workDir.artifactsDir, "old_0.9.0_x64-setup.exe"),
        "utf8",
      ),
    ).toBe("OLD-EXE");
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
  });

  it("取得が成功したとき従来の更新試験用の成果物も含めて配信対象が置き換わる", async () => {
    seedPreviousArtifacts();

    await fetchDraft({ client: fakeClient(buildGithub()), workDir });

    const names = fs.readdirSync(workDir.artifactsDir);
    expect(names).not.toContain("old_0.9.0_x64-setup.exe");
    expect(names).not.toContain("old_0.9.0_x64-setup.exe.sig");
    const written = JSON.parse(
      fs.readFileSync(path.join(workDir.artifactsDir, "release.json"), "utf8"),
    );
    expect(written.version).toBe("0.9.3");
    expect(written.source).toBe("draft");
    expect(written.notes).toBe("テスト本文");
  });
});

describe("下書きの取得（配信フォルダの入れ替え）", () => {
  it("入れ替えの途中で失敗したとき以前の配信対象を元に戻して案内を表示する", async () => {
    seedPreviousArtifacts();
    const before = snapshotArtifacts();
    let calls = 0;
    // 1 回目（以前の配信フォルダの退避）は成功し、2 回目（取得結果の配置）で失敗する
    const rename = (from: string, to: string) => {
      calls += 1;
      if (calls === 2) throw new Error("EBUSY: resource busy or locked");
      fs.renameSync(from, to);
    };

    const message = await messageOf(
      fetchDraft({ client: fakeClient(buildGithub()), workDir, rename }),
    );

    expect(message).toContain("入れ替えに失敗しました");
    expect(message).toContain("配信サーバーを止めて");
    expect(snapshotArtifacts()).toEqual(before);
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
    expect(fs.existsSync(workDir.backupDir)).toBe(false);
  });
});

describe("下書きの取得（gh の状態）", () => {
  it("gh コマンドが見つからないとき導入と認証の案内を表示して失敗する", async () => {
    seedPreviousArtifacts();
    const before = snapshotArtifacts();
    const error = Object.assign(new Error("spawn gh ENOENT"), {
      code: "ENOENT",
    });
    const { spawn } = fakeGhSpawn(buildGithub(), { error });

    const message = await messageOf(
      fetchDraft({ client: ghClientOf(spawn), workDir }),
    );

    expect(message).toContain("gh コマンドが見つかりません");
    expect(message).toContain("gh auth login");
    expect(snapshotArtifacts()).toEqual(before);
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
  });

  it("gh が GitHub に認証されていないとき認証の案内を表示して失敗する", async () => {
    seedPreviousArtifacts();
    const before = snapshotArtifacts();
    const { spawn } = fakeGhSpawn(buildGithub(), {
      failure: {
        code: 4,
        stderr: "To get started with GitHub CLI, please run:  gh auth login",
      },
    });

    const message = await messageOf(
      fetchDraft({ client: ghClientOf(spawn), workDir }),
    );

    expect(message).toContain("認証されていません");
    expect(message).toContain("gh auth login");
    expect(snapshotArtifacts()).toEqual(before);
    expect(fs.existsSync(workDir.stagingDir)).toBe(false);
  });
});

describe("下書きの取得（認証情報と読み取り専用）", () => {
  it("認証情報が表示内容と配信内容に含まれない", async () => {
    const env = { GH_TOKEN: TOKEN };
    const logs: string[] = [];

    // 失敗する取得: gh の stderr にトークンが含まれていても表示されない
    const failing = fakeGhSpawn(buildGithub(), {
      failure: { code: 1, stderr: `request failed (token=${TOKEN})` },
    });
    const message = await messageOf(
      fetchDraft({
        client: ghClientOf(failing.spawn, env),
        workDir,
        log: (line) => logs.push(line),
      }),
    );
    expect(message).not.toContain(TOKEN);

    // 成功する取得: 表示内容・配信内容のどちらにもトークンが含まれない
    const succeeding = fakeGhSpawn(buildGithub(), {
      stderrOnSuccess: `using token ${TOKEN}`,
    });
    await fetchDraft({
      client: ghClientOf(succeeding.spawn, env),
      workDir,
      log: (line) => logs.push(line),
    });

    expect(logs.length).toBeGreaterThan(0);
    for (const line of logs) expect(line).not.toContain(TOKEN);
    const files = listFilesRecursive(workDir.artifactsDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(fs.readFileSync(file).includes(TOKEN)).toBe(false);
    }
  });

  it("取得は GitHub 上のリリースを変更しない", async () => {
    const { spawn, calls } = fakeGhSpawn(buildGithub());

    await fetchDraft({ client: ghClientOf(spawn), workDir });

    // 一覧 1 回 + 6 個のダウンロード
    expect(calls.length).toBe(7);
    const forbidden = [
      "-X",
      "--method",
      "-f",
      "-F",
      "--field",
      "--raw-field",
      "--input",
    ];
    for (const call of calls) {
      expect(call.command).toBe("gh");
      expect(call.args[0]).toBe("api");
      for (const flag of forbidden) expect(call.args).not.toContain(flag);
    }
  });
});
