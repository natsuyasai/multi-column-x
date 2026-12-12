/**
 * 下書きリリースの成果物を更新試験に使うための判定ロジック（純粋関数のみ。I/O は行わない）。
 */

/**
 * @typedef {{ id: number, name: string, state: string, digest?: string | null }} ReleaseAsset
 * @typedef {{
 *   id: number,
 *   name: string,
 *   draft: boolean,
 *   created_at: string,
 *   published_at?: string | null,
 *   body?: string | null,
 *   assets: ReleaseAsset[],
 * }} ReleaseInfo
 * @typedef {{ id: number, name: string, sha256: string }} AssetPick
 * @typedef {{ installer: AssetPick, sig: AssetPick }} DesktopPick
 */

/** 取得に失敗した原因を表すエラー。message が利用者に表示される。 */
export class DraftFetchError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "DraftFetchError";
  }
}

const SAFE_ASSET_NAME = /^[A-Za-z0-9._-]+$/;
const SHA256_DIGEST = /^sha256:([0-9a-f]{64})$/i;

const WINDOWS_KEY = "windows-x86_64";
const LINUX_KEY = "linux-x86_64";
const WINDOWS_INSTALLER = /^.+_([^_]+)_x64-setup\.exe$/;
const LINUX_INSTALLER = /^.+_([^_]+)_amd64\.AppImage$/;
const APK_FILE = /^.+_([^_]+)_universal\.apk$/;

/**
 * 下書きを選ぶ。
 * - releaseId 指定: 一致する ID のリリース（下書きであること）
 * - 指定なし: 下書きのうち作成日時が最も新しいもの
 * @param {ReleaseInfo[]} releases
 * @param {{ releaseId?: number }} [opts]
 * @returns {ReleaseInfo}
 */
export function selectDraftRelease(releases, opts = {}) {
  const { releaseId } = opts;
  if (releaseId !== undefined) {
    const found = releases.find((r) => r.id === releaseId);
    if (!found) {
      throw new DraftFetchError(`リリース ID ${releaseId} が見つかりません`);
    }
    if (!found.draft) {
      throw new DraftFetchError(
        `リリース ID ${releaseId} は下書きではありません（公開済み）`,
      );
    }
    return found;
  }
  const drafts = releases.filter((r) => r.draft === true);
  if (drafts.length === 0) {
    throw new DraftFetchError(
      "下書きリリースが見つかりません。GitHub への認証（gh auth login）と、リポジトリへの書き込み権限を確認してください",
    );
  }
  return drafts.reduce((latest, r) =>
    Date.parse(r.created_at) > Date.parse(latest.created_at) ? r : latest,
  );
}

/**
 * latest.json（文字列）を解析する。url は読まない・保持しない。
 * @param {string} text
 * @returns {{ version: string, notes: string, pubDate: string | undefined, platforms: Record<string, { signature: string }> }}
 */
export function parseLatestJson(text) {
  /** @type {any} */
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DraftFetchError(
      "更新情報ファイル（latest.json）が JSON として読めません",
    );
  }
  if (
    json === null ||
    typeof json !== "object" ||
    typeof json.version !== "string" ||
    json.version.trim() === ""
  ) {
    throw new DraftFetchError(
      "更新情報ファイル（latest.json）に version がありません",
    );
  }
  /** @type {Record<string, { signature: string }>} */
  const platforms = {};
  const rawPlatforms =
    json.platforms !== null && typeof json.platforms === "object"
      ? json.platforms
      : {};
  for (const [key, value] of Object.entries(rawPlatforms)) {
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (/** @type {any} */ (value).signature) === "string"
    ) {
      platforms[key] = { signature: /** @type {any} */ (value).signature };
    }
  }
  return {
    version: json.version,
    notes: typeof json.notes === "string" ? json.notes : "",
    pubDate: typeof json.pub_date === "string" ? json.pub_date : undefined,
    platforms,
  };
}

/**
 * 採用するアセットの状態とハッシュ値を検査して AssetPick にする。
 * @param {ReleaseAsset} asset
 * @returns {AssetPick}
 */
function toPick(asset) {
  if (asset.state !== "uploaded") {
    throw new DraftFetchError(`${asset.name} のアップロードが完了していません`);
  }
  const match = SHA256_DIGEST.exec(asset.digest ?? "");
  if (!match) {
    throw new DraftFetchError(
      `${asset.name} のハッシュ値を GitHub から取得できません`,
    );
  }
  return { id: asset.id, name: asset.name, sha256: match[1].toLowerCase() };
}

/**
 * latest.json のアセットを選ぶ（名前が正確に latest.json のもの）。
 * 無ければ他の下書きへは切り替えず、リリース ID の指定を案内して失敗する。
 * @param {ReleaseAsset[]} assets
 * @returns {AssetPick}
 */
export function pickLatestJsonAsset(assets) {
  const asset = assets.find((a) => a.name === "latest.json");
  if (!asset) {
    throw new DraftFetchError(
      "更新情報ファイル（latest.json）がありません。リリースの作成が完了していない可能性があります。完成した下書きのリリース ID を --release-id で指定してください",
    );
  }
  return toPick(asset);
}

/**
 * 名前の形式とバージョン部分の完全一致で候補を絞る。
 * @param {ReleaseAsset[]} assets
 * @param {RegExp} pattern
 * @param {string} version
 */
function findCandidates(assets, pattern, version) {
  return assets.filter((a) => {
    if (!SAFE_ASSET_NAME.test(a.name)) return false;
    const m = pattern.exec(a.name);
    return m !== null && m[1] === version;
  });
}

/**
 * デスクトップ（インストーラ + .sig）を 1 組選ぶ。
 * @param {{ assets: ReleaseAsset[], version: string, pattern: RegExp, label: string, kind: string, platformKey: string }} p
 * @returns {DesktopPick}
 */
function pickDesktop({ assets, version, pattern, label, kind, platformKey }) {
  const candidates = findCandidates(assets, pattern, version);
  if (candidates.length === 0) {
    throw new DraftFetchError(
      `latest.json に ${label}（${platformKey}）の項目があるが、対応する成果物が下書きにありません`,
    );
  }
  if (candidates.length > 1) {
    const names = candidates.map((c) => c.name).join(", ");
    throw new DraftFetchError(
      `${label}（${platformKey}）の成果物が複数あります: ${names}`,
    );
  }
  const installer = candidates[0];
  const sigName = `${installer.name}.sig`;
  const sig = assets.find((a) => a.name === sigName);
  if (!sig) {
    throw new DraftFetchError(
      `${label}の${kind}（${installer.name}）の署名ファイル（${sigName}）がありません`,
    );
  }
  return { installer: toPick(installer), sig: toPick(sig) };
}

/**
 * 取得する成果物を選ぶ（メタデータだけで判定。ダウンロード前）。
 * latest.json は含めない（先に pickLatestJsonAsset で取得する）。
 * @param {{ assets: ReleaseAsset[], version: string, platformKeys: string[] }} p
 * @returns {{ windows?: DesktopPick, linux?: DesktopPick, apk?: AssetPick }}
 */
export function selectArtifacts({ assets, version, platformKeys }) {
  /** @type {{ windows?: DesktopPick, linux?: DesktopPick, apk?: AssetPick }} */
  const result = {};
  if (platformKeys.includes(WINDOWS_KEY)) {
    result.windows = pickDesktop({
      assets,
      version,
      pattern: WINDOWS_INSTALLER,
      label: "Windows",
      kind: "インストーラ",
      platformKey: WINDOWS_KEY,
    });
  }
  if (platformKeys.includes(LINUX_KEY)) {
    result.linux = pickDesktop({
      assets,
      version,
      pattern: LINUX_INSTALLER,
      label: "Linux",
      kind: "AppImage",
      platformKey: LINUX_KEY,
    });
  }
  const apks = findCandidates(assets, APK_FILE, version);
  if (apks.length > 1) {
    const names = apks.map((c) => c.name).join(", ");
    throw new DraftFetchError(`Android の APK が複数あります: ${names}`);
  }
  if (apks.length === 1) {
    result.apk = toPick(apks[0]);
  }
  if (!result.windows && !result.linux && !result.apk) {
    throw new DraftFetchError(
      `配信できる成果物がありません（バージョン ${version} に一致する採用できる成果物が下書きにありません）`,
    );
  }
  return result;
}

/**
 * ダウンロード後の検証（署名内容の突き合わせ）。署名ファイルの内容と latest.json の署名を trim して比較する。
 * @param {{ platformKey: string, sigText: string, latestSignature: string }} p
 */
export function verifySignature({ platformKey, sigText, latestSignature }) {
  if (sigText.trim() !== latestSignature.trim()) {
    throw new DraftFetchError(
      `${platformKey} の署名ファイルの内容が latest.json の署名と一致しません`,
    );
  }
}

/**
 * release.json の内容を作る。
 * @param {{
 *   release: ReleaseInfo,
 *   latest: ReturnType<typeof parseLatestJson>,
 *   windows?: { file: string, sig: string },
 *   linux?: { file: string, sig: string },
 *   apk?: { file: string, sha256: string },
 * }} p
 */
export function buildDraftReleaseJson({
  release,
  latest,
  windows,
  linux,
  apk,
}) {
  const body = (release.body ?? "").trim();
  return {
    version: latest.version,
    notes: body !== "" ? body : latest.notes,
    pubDate: latest.pubDate ?? release.published_at ?? release.created_at,
    source: "draft",
    draftId: release.id,
    ...(windows ? { windows } : {}),
    ...(linux ? { linux } : {}),
    ...(apk ? { apk } : {}),
  };
}

const SECRET_ENV_KEYS = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN"];

/**
 * 与えられた文字列（ログ・エラー）から環境変数のトークン値を *** に置換する。空のトークンは無視する。
 * @param {string} text
 * @param {Record<string, string | undefined>} env
 */
export function redactSecrets(text, env) {
  let result = text;
  for (const key of SECRET_ENV_KEYS) {
    const secret = env[key];
    if (typeof secret === "string" && secret !== "") {
      result = result.split(secret).join("***");
    }
  }
  return result;
}

/**
 * release.json（パース済み）が下書き由来か。source が "draft" のときだけ true。
 * @param {unknown} json
 */
export function isDraftReleaseJson(json) {
  return (
    json !== null &&
    typeof json === "object" &&
    /** @type {{ source?: unknown }} */ (json).source === "draft"
  );
}
