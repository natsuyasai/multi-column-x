import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  DraftFetchError,
  buildDraftReleaseJson,
  parseLatestJson,
  pickLatestJsonAsset,
  selectArtifacts,
  selectDraftRelease,
  verifySignature,
} from "./draft.mjs";

/**
 * @typedef {import("./draft.mjs").AssetPick} AssetPick
 * @typedef {{
 *   listReleases(): Promise<any[]>,
 *   downloadAsset(assetId: number, destPath: string): Promise<void>,
 * }} DraftClient
 */

/**
 * ファイルの SHA-256（小文字 hex）をストリームで計算する。
 * @param {string} filePath
 * @returns {Promise<string>}
 */
function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(filePath)
      .on("error", reject)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * 1 つの成果物を一時フォルダへダウンロードし、実ファイルのハッシュ値を GitHub の値と突き合わせる。
 * @param {{ client: DraftClient, stagingDir: string, pick: AssetPick, log: (line: string) => void }} p
 * @returns {Promise<string>} 保存先のパス
 */
async function download({ client, stagingDir, pick, log }) {
  log(`ダウンロード: ${pick.name}`);
  const dest = path.join(stagingDir, pick.name);
  await client.downloadAsset(pick.id, dest);
  const actual = await sha256OfFile(dest);
  if (actual !== pick.sha256) {
    throw new DraftFetchError(
      `${pick.name} のダウンロード内容のハッシュ値が GitHub のものと一致しません`,
    );
  }
  return dest;
}

/**
 * 一時フォルダを配信フォルダへ入れ替える。失敗したら以前の配信フォルダを元に戻す。
 * @param {{ artifactsDir: string, stagingDir: string, backupDir: string, log: (line: string) => void, rename: (from: string, to: string) => void }} p
 */
function swapIntoPlace({ artifactsDir, stagingDir, backupDir, log, rename }) {
  const failure = () =>
    new DraftFetchError(
      "配信フォルダの入れ替えに失敗しました。配信サーバーを止めてから再実行してください",
    );
  const hadPrevious = fs.existsSync(artifactsDir);
  fs.mkdirSync(path.dirname(artifactsDir), { recursive: true });
  if (hadPrevious) {
    fs.rmSync(backupDir, { recursive: true, force: true });
    try {
      rename(artifactsDir, backupDir);
    } catch {
      throw failure();
    }
  }
  try {
    rename(stagingDir, artifactsDir);
  } catch {
    if (hadPrevious) {
      try {
        rename(backupDir, artifactsDir);
      } catch {
        log(`以前の配信フォルダを元に戻せませんでした。退避先: ${backupDir}`);
      }
    }
    throw failure();
  }
  if (hadPrevious) {
    try {
      fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {
      log(`退避した以前の配信フォルダを削除できませんでした: ${backupDir}`);
    }
  }
}

/**
 * 下書きリリースの成果物を取得し、検証が済んだものだけを配信フォルダへ入れ替える。
 * 失敗した場合は以前の配信フォルダを変更しない。一時フォルダは成功・失敗どちらでも削除する。
 * @param {{
 *   client: DraftClient,
 *   workDir: { artifactsDir: string, stagingDir: string, backupDir: string },
 *   releaseId?: number,
 *   log?: (line: string) => void,
 *   rename?: (from: string, to: string) => void,
 * }} p
 * @returns {Promise<{ release: any, releaseJson: any }>}
 */
export async function fetchDraft({
  client,
  workDir,
  releaseId,
  log = () => {},
  rename = fs.renameSync,
}) {
  const { artifactsDir, stagingDir, backupDir } = workDir;

  const release = selectDraftRelease(await client.listReleases(), {
    releaseId,
  });
  log(`対象の下書き: ${release.name}（ID ${release.id}）`);

  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });
  try {
    const latestPick = pickLatestJsonAsset(release.assets);
    const latestPath = await download({
      client,
      stagingDir,
      pick: latestPick,
      log,
    });
    const latest = parseLatestJson(fs.readFileSync(latestPath, "utf8"));
    log(`更新情報ファイルのバージョン: ${latest.version}`);

    const picks = selectArtifacts({
      assets: release.assets,
      version: latest.version,
      platformKeys: Object.keys(latest.platforms),
    });

    /** @param {string} key @param {{ installer: AssetPick, sig: AssetPick }} pick */
    const fetchDesktop = async (key, pick) => {
      await download({ client, stagingDir, pick: pick.installer, log });
      const sigPath = await download({
        client,
        stagingDir,
        pick: pick.sig,
        log,
      });
      verifySignature({
        platformKey: key,
        sigText: fs.readFileSync(sigPath, "utf8"),
        latestSignature: latest.platforms[key].signature,
      });
      return { file: pick.installer.name, sig: pick.sig.name };
    };

    const windows = picks.windows
      ? await fetchDesktop("windows-x86_64", picks.windows)
      : undefined;
    const linux = picks.linux
      ? await fetchDesktop("linux-x86_64", picks.linux)
      : undefined;
    let apk;
    if (picks.apk) {
      await download({ client, stagingDir, pick: picks.apk, log });
      // ダウンロード内容と一致済みのハッシュ値（= 実ファイルの SHA-256）を配信情報に書く
      apk = { file: picks.apk.name, sha256: picks.apk.sha256 };
    }

    const releaseJson = buildDraftReleaseJson({
      release,
      latest,
      windows,
      linux,
      apk,
    });
    // latest.json は取得時の判定にだけ使う。配信は release.json から作るため、本番 URL 入りの生ファイルは残さない
    fs.rmSync(latestPath, { force: true });
    fs.writeFileSync(
      path.join(stagingDir, "release.json"),
      `${JSON.stringify(releaseJson, null, 2)}\n`,
    );

    swapIntoPlace({ artifactsDir, stagingDir, backupDir, log, rename });
    return { release, releaseJson };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
