/**
 * 自動更新用 latest.json の書き換えロジック（URL と更新内容）
 * @module updaterJson
 */

/** 配布する latest.json に必ず含まれるプラットフォームキー（tauri.conf.json の bundle.targets = nsis / appimage / deb に対応）。 */
export const REQUIRED_PLATFORMS = [
  "windows-x86_64",
  "windows-x86_64-nsis",
  "linux-x86_64",
  "linux-x86_64-appimage",
  "linux-x86_64-deb",
];

/**
 * `https://github.com/<owner>/<repo>/releases/latest/download/`
 *
 * @param {{ owner: string; repo: string }} repository
 * @returns {string}
 */
export const publicDownloadPrefix = ({ owner, repo }) =>
  `https://github.com/${owner}/${repo}/releases/latest/download/`;

const isPlainObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** @typedef {{ id: number; name: string }} ReleaseAsset */

/**
 * tauri-action が作った latest.json の url（api.github.com のアセット URL）を、
 * releases/latest/download の URL に書き換える。想定外の内容は例外にする。
 * 入力は変更せず、url を書き換えた新しいオブジェクトを返す。
 *
 * @param {any} latestJson
 * @param {ReleaseAsset[]} assets
 * @param {{ owner: string; repo: string }} repository
 * @returns {any}
 */
export const rewriteUpdaterJson = (latestJson, assets, { owner, repo }) => {
  if (!isPlainObject(latestJson?.platforms)) {
    throw new Error("latest.json has no platforms object");
  }
  if (Object.keys(latestJson.platforms).length === 0) {
    throw new Error("latest.json platforms is empty");
  }
  for (const key of REQUIRED_PLATFORMS) {
    if (!Object.hasOwn(latestJson.platforms, key)) {
      throw new Error(`latest.json is missing required platform: ${key}`);
    }
  }

  const apiAssetPrefix = `https://api.github.com/repos/${owner}/${repo}/releases/assets/`;
  const publicUrl = (asset) =>
    publicDownloadPrefix({ owner, repo }) + encodeURIComponent(asset.name);

  const rewriteUrl = (key, url) => {
    if (assets.some((a) => publicUrl(a) === url)) return url;
    // 末尾は assets の id（数字のみ）との文字列完全一致で判定する
    const asset = assets.find((a) => `${apiAssetPrefix}${a.id}` === url);
    if (!asset) {
      throw new Error(
        `latest.json platform ${key} has an unexpected url: ${url}`,
      );
    }
    return publicUrl(asset);
  };

  const rewriteEntry = (key, entry) => {
    if (typeof entry?.signature !== "string" || entry.signature === "") {
      throw new Error(`latest.json platform ${key} has no signature`);
    }
    if (typeof entry.url !== "string") {
      throw new Error(`latest.json platform ${key} has no url`);
    }
    return { ...entry, url: rewriteUrl(key, entry.url) };
  };

  const platforms = Object.fromEntries(
    Object.entries(latestJson.platforms).map(([key, entry]) => [
      key,
      rewriteEntry(key, entry),
    ]),
  );
  return { ...latestJson, platforms };
};

/**
 * アセットの取得結果を JSON オブジェクトにする。
 * octokit はアセットの content-type によって ArrayBuffer / 文字列 / パース済みオブジェクトを返す。
 */
const parseDownloadedJson = (data) => {
  if (typeof data === "string") return JSON.parse(data);
  // instanceof は別レルムの ArrayBuffer を判定できないため、タグ文字列で判定する
  if (Object.prototype.toString.call(data) === "[object ArrayBuffer]") {
    return JSON.parse(Buffer.from(data).toString("utf8"));
  }
  return data;
};

/**
 * GitHub API（actions/github-script の github）を使い、下書きリリースの latest.json を書き換えて上げ直す。
 * notes（デスクトップの更新ダイアログに出る更新内容）には、実行した時点のリリース本文を入れる。
 * 後から本文を手直しした場合は、このジョブを再実行すると取り込める。
 *
 * @param {{ github: any; owner: string; repo: string; releaseId: number }} params
 * @returns {Promise<any>} 書き換え後の latest.json
 */
export const rewriteReleaseUpdaterJson = async ({
  github,
  owner,
  repo,
  releaseId,
}) => {
  const { data: assets } = await github.rest.repos.listReleaseAssets({
    owner,
    repo,
    release_id: releaseId,
    per_page: 100,
  });
  const assetId = assets.find((a) => a.name === "latest.json")?.id;
  if (assetId === undefined) {
    throw new Error("release has no latest.json asset");
  }
  const { data } = await github.request(
    "GET /repos/{owner}/{repo}/releases/assets/{asset_id}",
    {
      owner,
      repo,
      asset_id: assetId,
      headers: { accept: "application/octet-stream" },
    },
  );
  const latestJson = parseDownloadedJson(data);
  // 書き換えを先に行う。ここで失敗した場合は削除もアップロードもしない。
  const rewritten = rewriteUpdaterJson(latestJson, assets, { owner, repo });
  const { data: release } = await github.rest.repos.getRelease({
    owner,
    repo,
    release_id: releaseId,
  });
  const result = { ...rewritten, notes: release.body ?? "" };
  // 書き換え済み（ジョブの再実行）なら上げ直さない
  if (JSON.stringify(result) === JSON.stringify(latestJson)) return result;
  await github.rest.repos.deleteReleaseAsset({
    owner,
    repo,
    asset_id: assetId,
  });
  const body = Buffer.from(JSON.stringify(result, null, 2), "utf8");
  // content-type を application/json にしないこと。デスクトップのジョブを再実行すると
  // tauri-action は既存の latest.json を Buffer.from(data).toString() で読むため、
  // octokit がオブジェクトにパースして返すと壊れる。
  await github.rest.repos.uploadReleaseAsset({
    owner,
    repo,
    release_id: releaseId,
    name: "latest.json",
    data: body,
    headers: {
      "content-type": "application/octet-stream",
      "content-length": body.length,
    },
  });
  return result;
};
