// src-tauri/src/inject/_src/header_customizer.ts
/// <reference path="./types.d.ts" />
import React from "react";
import { createRoot } from "react-dom/client";
import { HeaderCustomizer } from "./HeaderCustomizer";

(function () {
  function mount() {
    if (!document.body) {
      setTimeout(mount, 50);
      return;
    }
    if (document.getElementById("multi-column-x-header-customizer-root"))
      return;
    const container = document.createElement("div");
    container.id = "multi-column-x-header-customizer-root";
    document.body.appendChild(container);
    createRoot(container).render(React.createElement(HeaderCustomizer));
  }

  const config = window.__multiColumnXConfig;
  const shouldMount = Boolean(
    config?.hideHeaderEnabled || config?.hideTweetInputEnabled,
  );

  if (shouldMount) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mount);
    } else {
      mount();
    }
  }
})();
