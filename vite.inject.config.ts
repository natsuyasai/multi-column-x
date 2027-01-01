// vite.inject.config.ts
import { defineConfig, Plugin } from "vite";
import { resolve } from "path";
import react from "@vitejs/plugin-react";

const srcDir = resolve(import.meta.dirname, "src-tauri/src/inject/_src");
const outDir = resolve(import.meta.dirname, "src-tauri/src/inject");

// React を含まない通常エントリ (ES modules)
const plainEntries = [
  "dom_observer",
  "i18n",
  "x_dom",
  "image_popup",
  "tab_selector",
  "custom_css",
  "auto_reload",
  "return_to_last_read",
  "scroll_event",
  "popup_reuse",
  "popup_toolbar_space",
  "popup_toolbar",
  "popup_video_autoplay",
  "context_menu",
  "video_control",
  "mediaviewer_autoplay",
  "small_image",
  "hide_ad",
  "hide_grok_button",
  "keyboard_shortcut",
  "ng_word",
  "blur_image",
  "sidebar_hide",
  "mobile_area_hide",
  "safe_area_reset",
  "notification_header_hide",
  "compose_only",
  "compose_dom",
  "compose_spotlight",
  "compose_window",
  "video_long_press_menu",
  "api_rate_limit_monitor",
  "emoji_font_fix",
  "skeleton_shimmer_stop",
  // 起動スクリプトには入れず、Rust が尋ねるときだけ評価する
  "column_activity",
  "media_preview",
  // 拡大表示ウィンドウのページ専用（X のページには注入しない）
  "media_preview_page",
];

// React を含む header_customizer は IIFE で個別ビルド（IIFE は単一ファイルにまとまる）
const reactEntry = "header_customizer";

// document.head が null のタイミングで appendChild が呼ばれる問題を防ぐプラグイン
function safeHeadInjectPlugin(): Plugin {
  return {
    name: "safe-head-inject",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        chunk.code = chunk.code.replace(
          /document\.head\.appendChild\(([^)]+)\)/g,
          "(function(el){if(document.head){document.head.appendChild(el);}else{document.addEventListener('DOMContentLoaded',function(){document.head.appendChild(el);});}})($1)",
        );
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  if (mode === "react") {
    // header_customizer のみ: React バンドル込みの IIFE (単一エントリ)
    return {
      plugins: [react(), safeHeadInjectPlugin()],
      build: {
        outDir,
        emptyOutDir: false,
        minify: false,
        rollupOptions: {
          input: resolve(srcDir, `${reactEntry}.ts`),
          output: {
            format: "iife",
            entryFileNames: `${reactEntry}.js`,
          },
        },
      },
    };
  }

  // デフォルト: 通常スクリプト群を ES modules でビルド
  return {
    build: {
      outDir,
      emptyOutDir: false,
      minify: false,
      rollupOptions: {
        input: Object.fromEntries(
          plainEntries.map((name) => [name, resolve(srcDir, `${name}.ts`)]),
        ),
        output: {
          format: "es",
          entryFileNames: "[name].js",
        },
      },
    },
  };
});
