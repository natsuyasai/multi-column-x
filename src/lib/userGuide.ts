/** 利用ガイドの「自動更新のタイミング」ページ（日本語版・英語版）。固定値（capability の許可 URL と一字違わず一致させること）。 */
export const AUTO_RELOAD_TIMING_GUIDE_URL_JA =
  "https://natsuyasai.github.io/multi-column-x/auto-reload-timing";
export const AUTO_RELOAD_TIMING_GUIDE_URL_EN =
  "https://natsuyasai.github.io/multi-column-x/en/auto-reload-timing";

/** アプリの表示言語（適用済みの i18n.language）に合う版の URL。日本語以外は英語版 */
export function autoReloadTimingGuideUrl(language: string): string {
  return language === "ja"
    ? AUTO_RELOAD_TIMING_GUIDE_URL_JA
    : AUTO_RELOAD_TIMING_GUIDE_URL_EN;
}

/** 利用ガイドのトップページ（日本語版・英語版）。固定値（capability の許可 URL と一字違わず一致させること）。 */
export const USER_GUIDE_TOP_URL_JA =
  "https://natsuyasai.github.io/multi-column-x/";
export const USER_GUIDE_TOP_URL_EN =
  "https://natsuyasai.github.io/multi-column-x/en/";

/** アプリの表示言語（適用済みの i18n.language）に合う版の利用ガイドのトップページの URL。日本語以外は英語版 */
export function userGuideTopUrl(language: string): string {
  return language === "ja" ? USER_GUIDE_TOP_URL_JA : USER_GUIDE_TOP_URL_EN;
}
