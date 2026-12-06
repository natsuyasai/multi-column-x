// メディアの拡大表示のエントリ。カラムの起動スクリプト（設定が有効な場合）と、
// ポップアップの起動スクリプトに含まれる。PC はホバー、Android は長押しで動く。

import { mcxPreviewStartDesktop } from "./media_preview_desktop";
import { mcxPreviewStartTouch } from "./media_preview_touch";

(function () {
  const config = window.__multiColumnXConfig;
  const enabled =
    config?.mediaPreviewEnabled === true ||
    window.__mcxMediaPreviewEnabled === true;
  if (!enabled) return;
  if (window.__mcxMediaPreview || window.__mcxMediaPreviewTouch) return;
  // Android の起動スクリプトにだけ付く目印（カラムは設定、ポップアップは専用の目印）。
  // ブリッジの有無からは推測しない。PC のホバーは Android では動かさない
  const isAndroid =
    config?.mediaPopupRequiresMultiColumn === true ||
    window.__mcxMediaPreviewAndroid === true;
  if (isAndroid) mcxPreviewStartTouch();
  else mcxPreviewStartDesktop();
})();
