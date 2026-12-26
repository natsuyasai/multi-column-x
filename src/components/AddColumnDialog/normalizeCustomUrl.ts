import { URL_MAX_LENGTH } from "@/store/backupLimits";

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/**
 * スキームの無い URL に https:// を補う。`mailto:` などの別のスキームや、
 * ホスト名に見えない語（ドットを含まない語）は補わない。
 */
function completeScheme(text: string): string | null {
  if (/^[a-z\d+.-]*:\/\//i.test(text)) return null;
  const rest = text.replace(/^\/\//, "");
  if (rest.startsWith("/")) return null;
  const candidate = `https://${rest}`;
  const url = parseUrl(candidate);
  if (!url || url.username || url.password) return null;
  // 解析は数字だけの語を IP アドレスに変えるので、ドットの有無は入力のまま見る
  const [typedHost] = rest.split(/[/?#]/);
  const looksLikeHost =
    typedHost.includes(".") ||
    url.hostname === "localhost" ||
    url.hostname.startsWith("[");
  return looksLikeHost ? candidate : null;
}

/**
 * カスタム URL・外部サイトの入力を、開ける http/https の URL にする。使えない入力は null。
 * 判定の手順は Rust 側の exportable_url（commands/backup/format.rs）と同じにすること。
 */
export function normalizeCustomUrl(input: string): string | null {
  const text = input.trim();
  const url = parseUrl(text);
  const isHttp = url?.protocol === "http:" || url?.protocol === "https:";
  const normalized = isHttp ? text : completeScheme(text);
  return normalized !== null && normalized.length <= URL_MAX_LENGTH
    ? normalized
    : null;
}
