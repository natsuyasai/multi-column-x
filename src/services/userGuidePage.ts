import { openUrl } from "@tauri-apps/plugin-opener";
import { autoReloadTimingGuideUrl, userGuideTopUrl } from "@/lib/userGuide";

/**
 * 利用ガイドの「自動更新のタイミング」ページを既定ブラウザで開く。
 * 開く URL は表示言語から決まる固定の 2 件だけ（任意の URL を引数で受け取らない）。capability の許可 URL もこの 2 件に限定している。
 */
export function openAutoReloadTimingGuide(language: string): Promise<void> {
  return openUrl(autoReloadTimingGuideUrl(language));
}

/**
 * 利用ガイドのトップページを既定ブラウザで開く。
 * 開く URL は表示言語から決まる固定の 2 件だけ（任意の URL を引数で受け取らない）。capability の許可 URL もこの 2 件に限定している。
 */
export function openUserGuideTop(language: string): Promise<void> {
  return openUrl(userGuideTopUrl(language));
}
