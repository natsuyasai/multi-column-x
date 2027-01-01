// mod.rs は inject の .js を 1 本のスクリプトに連結して実行する。
// ファイル間でトップレベル宣言名が衝突すると SyntaxError で注入全体が動かなくなるため、
// ビルド済み .js を mod.rs の連結対象どおりに連結して構文だけを検証する（実行はしない）。
// ビルド済み .js が無い環境（build:inject 前）ではスキップする。
import { describe, it, expect } from "vitest";

// mod.rs の script_parts / build_init_script が include_str! で連結する対象
const CONCAT_TARGETS = [
  "dom_observer",
  "i18n",
  "x_dom",
  "tab_selector",
  "header_customizer",
  "auto_reload",
  "return_to_last_read",
  "video_control",
  "mediaviewer_autoplay",
  "small_image",
  "blur_image",
  "hide_ad",
  "hide_grok_button",
  "ng_word",
  "custom_css",
  "image_popup",
  "context_menu",
  "scroll_event",
  "keyboard_shortcut",
  "sidebar_hide",
  "mobile_area_hide",
  "safe_area_reset",
  "notification_header_hide",
  "compose_only",
  "compose_dom",
  "compose_spotlight",
  "video_long_press_menu",
  "media_preview",
  "api_rate_limit_monitor",
  "emoji_font_fix",
  "skeleton_shimmer_stop",
];

// mod.rs の build_popup_init_script / popup_media_preview_script / compose_window_script が連結する対象
const POPUP_CONCAT_TARGETS = [
  "dom_observer",
  "i18n",
  "x_dom",
  "popup_reuse",
  "popup_toolbar_space",
  "popup_toolbar",
  "popup_video_autoplay",
  "media_preview",
  "compose_dom",
  "compose_spotlight",
  "compose_window",
  "safe_area_reset",
  "skeleton_shimmer_stop",
];

const built = import.meta.glob("../*.js", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const hasBuilt = Object.keys(built).length > 0;

const modRs = Object.values(
  import.meta.glob("../mod.rs", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>,
)[0];

// ソースだけを読むのでビルド前でも検証する
describe("連結の検証対象の一覧", () => {
  it("mod.rsがinclude_strで取り込むスクリプトはすべて連結の検証対象にある", () => {
    const production = modRs.split("#[cfg(test)]")[0];
    const included = Array.from(
      production.matchAll(/include_str!\(\s*"([^"]+)\.js"/g),
      (match) => match[1],
    );

    expect(included.length).toBeGreaterThan(0);
    const targets = new Set([...CONCAT_TARGETS, ...POPUP_CONCAT_TARGETS]);
    expect(included.filter((name) => !targets.has(name))).toEqual([]);
  });
});

describe.skipIf(!hasBuilt)("注入スクリプトの連結", () => {
  it("注入スクリプトを連結してもトップレベル宣言が衝突しない", () => {
    const parts = CONCAT_TARGETS.map((name) => {
      const source = built[`../${name}.js`];
      expect(source, `${name}.js がビルドされている`).toBeDefined();
      return source;
    });
    // 構文チェックのみ（new Function は生成するだけで呼び出さない）
    expect(() => new Function(parts.join("\n"))).not.toThrow();
  });

  it.each(["media_preview", "media_preview_page"])(
    "%s のスクリプトにはimportもexportも残らない",
    (name) => {
      const source = built[`../${name}.js`];

      expect(source, `${name}.js がビルドされている`).toBeDefined();
      expect(source).not.toMatch(/^\s*(import|export)\b/m);
    },
  );

  it("ポップアップの連結でもimportもexportも残らずトップレベル宣言が衝突しない", () => {
    const joined = POPUP_CONCAT_TARGETS.map(
      (name) => built[`../${name}.js`],
    ).join("\n");

    expect(joined).not.toMatch(/^\s*(import|export)\b/m);
    expect(() => new Function(joined)).not.toThrow();
  });

  // function の重複は構文エラーにならず後勝ちで上書きされるため、名前の接頭辞で衝突を防ぐ
  it("拡大表示のスクリプトのトップレベル名にはすべて専用の接頭辞が付いている", () => {
    const declarations = Array.from(
      built["../media_preview.js"].matchAll(
        /^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z0-9_$]+)/gm,
      ),
      (match) => match[1],
    );

    expect(declarations.length).toBeGreaterThan(0);
    expect(
      declarations.filter(
        (name) => !/^(mcxPreview|McxPreview|MCX_PREVIEW_)/.test(name),
      ),
    ).toEqual([]);
  });
});
