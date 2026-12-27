// src/lib/officialSettingsSnapshot.ts
// 公式設定ポップアップから届いたスナップショット文字列の検証・無害化（Tauri / React 非依存）
import { OFFICIAL_SETTINGS_WHITELIST_KEYS } from "../constants/ipc";

/** nightMode として許可する値（Cookie "night_mode" へ直接埋め込まれるため allowlist で検証する） */
const ALLOWED_NIGHT_MODES: readonly (string | null)[] = ["0", "1", "2", null];

type WhitelistKey = (typeof OFFICIAL_SETTINGS_WHITELIST_KEYS)[number];

const isBoolean = (value: unknown): boolean => typeof value === "boolean";

/** X の設定値として受け付ける形（キーごと）。形が違う値は配布しない。 */
const VALUE_VALIDATORS: Record<WhitelistKey, (value: unknown) => boolean> = {
  // 色の名前（"blue500" など）
  themeColor: (value) =>
    typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value),
  highContrastEnabled: isBoolean,
  reducedMotionEnabled: isBoolean,
  shouldAutoPlayGif: isBoolean,
  shouldAutoTagLocation: isBoolean,
  showTweetMediaDetailDrawer: isBoolean,
  autoPollNewTweets: isBoolean,
};

/**
 * 公式設定スナップショット（任意の文字列が届き得る）を検証し、ホワイトリストで絞り込んだ
 * 安全な JSON 文字列を返す。JSON として不正、またはオブジェクトでなければ null。
 *
 * nightMode は型チェックではなく既知の値("0"/"1"/"2"/null)のみを許可する
 * （Cookie属性インジェクション対策）。許可外の値は出力から省かれる。
 */
export function sanitizeOfficialSettingsSnapshot(
  snapshot: string,
): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(snapshot);
  } catch {
    return null; // 不正なペイロードは配布しない
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const parsedObj = parsed as Record<string, unknown>;
  const incomingLocal =
    typeof parsedObj.local === "object" && parsedObj.local !== null
      ? (parsedObj.local as Record<string, unknown>)
      : {};
  const whitelistedLocal: Record<string, unknown> = {};
  for (const key of OFFICIAL_SETTINGS_WHITELIST_KEYS) {
    if (
      Object.prototype.hasOwnProperty.call(incomingLocal, key) &&
      VALUE_VALIDATORS[key](incomingLocal[key])
    ) {
      whitelistedLocal[key] = incomingLocal[key];
    }
  }
  // "0"=デフォルト/"2"=ブラックを実観測、"1"=dim相当は未観測だが値域として許容。
  const nightMode = ALLOWED_NIGHT_MODES.includes(
    parsedObj.nightMode as string | null,
  )
    ? (parsedObj.nightMode as string | null)
    : undefined;
  return JSON.stringify({ local: whitelistedLocal, nightMode });
}

/**
 * 配布してよい報告なら、安全なスナップショットを返す。登録に無いアカウントからの報告は配布しない
 * （配布元が見つからないと、全アカウントが書き込みの対象になるため）。
 */
export function acceptOfficialSettingsReport(
  report: { accountId: string; snapshot: string },
  accounts: readonly { id: string }[],
): string | null {
  if (!accounts.some((account) => account.id === report.accountId)) return null;
  return sanitizeOfficialSettingsSnapshot(report.snapshot);
}
