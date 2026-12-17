// TS/Rust デフォルト設定のドリフト検出。
// Rust 側の対応テスト: src-tauri/src/commands/settings.rs の default_settings_match_contract_fixture
// デフォルト値を変更したら contracts/default-settings.json を再生成すること。
import { describe, it, expect } from "vitest";
import fixture from "../../contracts/default-settings.json";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "./index";

describe("TS/Rust デフォルト設定の契約", () => {
  it("DEFAULT_GLOBAL_SETTINGSがRust側Defaultと一致する", () => {
    // defaultAccountId は Rust では Option::None（JSON null）、TS ではキー省略で表現する。
    // この表現差のみ許容し、残りのフィールドは構造ごと比較する。
    const { defaultAccountId, ...expected } = fixture.globalSettings;
    expect(defaultAccountId).toBeNull();
    expect(DEFAULT_GLOBAL_SETTINGS).toEqual(expected);
  });

  it("画像ポップアップ既定値がtrueである", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.imagePopupEnabled).toBe(true);
  });

  it("ポスト内のGrokボタンを非表示にする設定の既定値はOFFである", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.hideGrokButtonEnabled).toBe(false);
    expect(fixture.globalSettings.hideGrokButtonEnabled).toBe(false);
  });

  it("既定ではアプリUIの表示サイズは端末に合わせるが選ばれている", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.uiScale).toBe("auto");
    expect(fixture.globalSettings.uiScale).toBe("auto");
  });

  it("初回起動時の言語設定は自動である", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.language).toBe("auto");
    expect(fixture.globalSettings.language).toBe("auto");
  });

  it("動画ポップアップ既定値がtrueである", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.videoPopupEnabled).toBe(true);
  });

  it("設定の値がない状態で起動すると拡大表示はOFFになる", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.mediaPreviewEnabled).toBe(false);
    expect(fixture.globalSettings.mediaPreviewEnabled).toBe(false);
  });

  it("設定の値がない状態で起動すると拡大表示の最大サイズは大になる", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.mediaPreviewMaxSize).toBe("large");
    expect(fixture.globalSettings.mediaPreviewMaxSize).toBe("large");
  });

  it("設定の値がない状態で起動すると非アクティブでも拡大表示する設定はOFFになる", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.mediaPreviewWhileInactive).toBe(false);
    expect(fixture.globalSettings.mediaPreviewWhileInactive).toBe(false);
  });

  it("設定の値がない状態で起動すると拡大表示の動画の音はONになる", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.mediaPreviewSound).toBe(true);
    expect(fixture.globalSettings.mediaPreviewSound).toBe(true);
  });

  it("ポップアップの位置とサイズの既定値はどの定義でもメインウィンドウに合わせるである", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.popupWindowBoundsMode).toBe("fixed");
    expect(fixture.globalSettings.popupWindowBoundsMode).toBe("fixed");
  });

  it("自動更新の動作の既定値はどの定義でも揺らぎありで最小化時だけ見送る", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.autoReloadTiming).toBe("jitter");
    expect(fixture.globalSettings.autoReloadTiming).toBe("jitter");
    expect(DEFAULT_GLOBAL_SETTINGS.autoReloadSkipWhenInactive).toBe(false);
    expect(fixture.globalSettings.autoReloadSkipWhenInactive).toBe(false);
    expect(DEFAULT_GLOBAL_SETTINGS.autoReloadSkipWhenMinimized).toBe(true);
    expect(fixture.globalSettings.autoReloadSkipWhenMinimized).toBe(true);
    expect(DEFAULT_GLOBAL_SETTINGS.autoReloadSkipHiddenColumns).toBe(false);
    expect(fixture.globalSettings.autoReloadSkipHiddenColumns).toBe(false);
  });

  it("同じアカウントの自動更新の回数の既定値はどの定義でも4回である", () => {
    expect(DEFAULT_GLOBAL_SETTINGS.autoReloadAccountMaxStarts).toBe(4);
    expect(fixture.globalSettings.autoReloadAccountMaxStarts).toBe(4);
  });

  it("fixtureのaccounts/columnsは空配列である", () => {
    expect(fixture.accounts).toEqual([]);
    expect(fixture.columns).toEqual([]);
  });

  it("DEFAULT_COLUMN_SETTINGSがRust側Defaultと一致する", () => {
    expect(DEFAULT_COLUMN_SETTINGS).toEqual(fixture.columnSettings);
  });
});
