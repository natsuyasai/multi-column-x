import fs from "node:fs";
import { DraftFetchError, redactSecrets } from "./draft.mjs";

/**
 * @typedef {import("node:child_process").ChildProcess} ChildProcess
 * @typedef {(command: string, args: string[], options: object) => ChildProcess} SpawnFn
 * @typedef {Record<string, string | undefined>} Env
 */

const STDERR_EXCERPT_LENGTH = 300;

/**
 * 一覧取得の gh 引数。読み取り専用（api + エンドポイントのみ）。
 * @param {string} repo
 */
export function buildListArgs(repo) {
  return ["api", `repos/${repo}/releases?per_page=100`];
}

/**
 * ダウンロードの gh 引数。読み取り専用（api + ヘッダ + エンドポイントのみ）。
 * @param {string} repo
 * @param {number} assetId
 */
export function buildDownloadArgs(repo, assetId) {
  return [
    "api",
    "-H",
    "Accept: application/octet-stream",
    `repos/${repo}/releases/assets/${assetId}`,
  ];
}

/**
 * gh の終了結果を利用者向けのエラーに分類する。トークンは必ずマスクする。
 * @param {{ code: number | null, stderr: string }} result
 * @param {Env} env
 */
function classifyFailure({ stderr }, env) {
  if (/gh auth login|authentication|HTTP 401/i.test(stderr)) {
    return new DraftFetchError(
      "gh が GitHub に認証されていません。gh auth login で認証してください",
    );
  }
  const excerpt = redactSecrets(stderr, env).slice(0, STDERR_EXCERPT_LENGTH);
  return new DraftFetchError(`gh の実行に失敗しました: ${excerpt}`);
}

/**
 * gh を起動できなかった（spawn の error イベント / 例外）ときのエラーにする。
 * @param {unknown} err
 * @param {Env} env
 */
function classifySpawnError(err, env) {
  if (err instanceof DraftFetchError) return err;
  if (/** @type {{ code?: string }} */ (err)?.code === "ENOENT") {
    return new DraftFetchError(
      "gh コマンドが見つかりません。GitHub CLI（gh）を導入し、gh auth login で認証してください",
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  return new DraftFetchError(
    `gh を起動できませんでした: ${redactSecrets(message, env).slice(0, STDERR_EXCERPT_LENGTH)}`,
  );
}

/**
 * gh クライアントを作る。spawn は node:child_process.spawn 互換（テストで差し替える）。env は process.env 互換。
 * 実行するのは GET だけ（リリースの一覧・成果物のダウンロード）。
 * @param {{ repo: string, spawn: SpawnFn, env: Env }} p
 */
export function createGhClient({ repo, spawn, env }) {
  /**
   * gh を起動し、終了を待つ Promise を返す。stderr は起動直後から集める。
   * @param {string[]} args
   * @returns {{ child: ChildProcess, exited: Promise<{ code: number | null, stderr: string }> }}
   */
  function start(args) {
    /** @type {ChildProcess} */
    let child;
    try {
      child = spawn("gh", args, {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      throw classifySpawnError(err, env);
    }
    /** @type {Buffer[]} */
    const stderrChunks = [];
    child.stderr?.on("data", (chunk) => stderrChunks.push(Buffer.from(chunk)));
    const exited = new Promise((resolve, reject) => {
      child.once("error", (err) => reject(classifySpawnError(err, env)));
      child.once("close", (code) =>
        resolve({
          code,
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        }),
      );
    });
    return { child, exited };
  }

  /**
   * 終了コードが 0 でなければ分類したエラーで失敗する Promise にする。
   * @param {Promise<{ code: number | null, stderr: string }>} exited
   */
  async function failOnNonZero(exited) {
    const result = await exited;
    if (result.code !== 0) throw classifyFailure(result, env);
  }

  return {
    /** リリース一覧（配列）を返す。 */
    async listReleases() {
      const { child, exited } = start(buildListArgs(repo));
      /** @type {Buffer[]} */
      const chunks = [];
      child.stdout?.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      await failOnNonZero(exited);
      const text = Buffer.concat(chunks).toString("utf8");
      /** @type {unknown} */
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new DraftFetchError(
          "gh の出力（リリース一覧）を JSON として読めません",
        );
      }
      if (!Array.isArray(json)) {
        throw new DraftFetchError(
          "gh の出力（リリース一覧）が配列ではありません",
        );
      }
      return json;
    },

    /**
     * 成果物を destPath へストリームで書く（大きなファイルをバッファに貯めない）。
     * gh の終了コードが 0 であることと、書き込みの完了の両方を待つ。
     * @param {number} assetId
     * @param {string} destPath
     */
    async downloadAsset(assetId, destPath) {
      const { child, exited } = start(buildDownloadArgs(repo, assetId));
      const out = fs.createWriteStream(destPath);
      const written = new Promise((resolve, reject) => {
        out.once("finish", resolve);
        out.once("error", reject);
      });
      child.stdout?.pipe(out);
      try {
        await Promise.all([failOnNonZero(exited), written]);
      } catch (err) {
        child.stdout?.unpipe(out);
        out.destroy();
        child.kill?.();
        if (err instanceof DraftFetchError) throw err;
        const message = err instanceof Error ? err.message : String(err);
        throw new DraftFetchError(
          `ダウンロードした内容をファイルへ書けませんでした: ${redactSecrets(message, env).slice(0, STDERR_EXCERPT_LENGTH)}`,
        );
      }
    },
  };
}
