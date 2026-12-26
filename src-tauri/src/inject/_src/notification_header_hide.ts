// src-tauri/src/inject/_src/notification_header_hide.ts
(function () {
  const STYLE_ID = "multi-column-x-notification-header-hide";

  function inject(): void {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    // 設定リンクを含む div のうち、タブ列やナビも含む外側の div は除く（aria-label は表示言語で変わるので使わない）
    style.textContent = `div:has(a[data-testid="settingsAppBar"][href="/settings/notifications"]):not(:has(nav, [role="tablist"])) { display: none !important; }`;
    document.head.appendChild(style);
  }

  if (document.head) {
    inject();
  } else {
    document.addEventListener("DOMContentLoaded", inject);
  }
})();
