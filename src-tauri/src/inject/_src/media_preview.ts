// メディアの拡大表示のエントリ。カラムの起動スクリプト（設定が有効なデスクトップだけ）と、
// ポップアップの起動スクリプトに含まれる。

import { mcxPreviewStartDesktop } from "./media_preview_desktop";

(function () {
  const config = window.__multiColumnXConfig;
  const enabled =
    config?.mediaPreviewEnabled === true ||
    window.__mcxMediaPreviewEnabled === true;
  if (!enabled) return;
  // Android の起動スクリプトにだけ付く目印。ホバーの拡大表示は Android では動かさない
  if (config?.mediaPopupRequiresMultiColumn === true) return;
  if (window.__mcxMediaPreview) return;
  mcxPreviewStartDesktop();
})();
