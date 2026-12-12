import { describe, expect, it } from "vitest";
import {
  DEFAULT_COLUMN_SETTINGS,
  type Column,
  type GlobalSettings,
} from "@/types";
import { buildNewColumn, type AddColumnFormValues } from "./buildNewColumn";

const globalSettings = {
  defaultAutoReloadEnabled: false,
  defaultAutoReloadInterval: 90,
  defaultShowCountdown: false,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: false,
  defaultShowCustomMenu: true,
  defaultScrollPosRestoreEnabled: false,
  defaultColumnCustomCSS: "body{}",
  smallImageEnabled: true,
  smallImageWidth: "40%",
  blurImageEnabled: true,
  blurImageAmount: "8px",
} as GlobalSettings;

const form = (
  patch: Partial<AddColumnFormValues> = {},
): AddColumnFormValues => ({
  accountId: "acc-1",
  pageType: "home",
  homeTabName: "",
  searchQuery: "",
  listId: "",
  customUrl: "",
  label: "",
  ...patch,
});

const build = (
  patch: Partial<AddColumnFormValues> = {},
  options: { isExternal?: boolean; existingColumns?: Column[] } = {},
) =>
  buildNewColumn({
    id: "new-id",
    form: form(patch),
    isExternal: options.isExternal ?? false,
    globalSettings,
    existingColumns: options.existingColumns ?? [],
  });

describe("buildNewColumn", () => {
  it("既存カラムが無いときは1列目に配置される", () => {
    expect(build().gridCol).toBe(1);
  });

  it("既存カラムの最大の列番号の次の列に配置され0以下の列番号は無視される", () => {
    const existingColumns = [{ gridCol: 2 }, { gridCol: 0 }, { gridCol: 5 }];
    expect(
      build({}, { existingColumns: existingColumns as Column[] }).gridCol,
    ).toBe(6);
  });

  it("ホームのタブ名は入力があるときだけ設定される", () => {
    expect(build({ homeTabName: "おすすめ" }).homeTabName).toBe("おすすめ");
    expect(build().homeTabName).toBeUndefined();
  });

  it("ホーム以外ではタブ名を入力していてもhomeTabNameは設定されない", () => {
    expect(
      build({ pageType: "list", homeTabName: "おすすめ" }).homeTabName,
    ).toBeUndefined();
  });

  it("検索では検索クエリと最新タブ指定が設定される", () => {
    const column = build({ pageType: "search", searchQuery: "rust" });
    expect(column.searchQuery).toBe("rust");
    expect(column.searchLiveTab).toBe(true);
  });

  it("検索以外では検索クエリと最新タブ指定は設定されない", () => {
    const column = build({ pageType: "home", searchQuery: "rust" });
    expect(column.searchQuery).toBeUndefined();
    expect(column.searchLiveTab).toBeUndefined();
  });

  it("リストではリストIDだけが設定される", () => {
    const column = build({ pageType: "list", listId: "123", customUrl: "u" });
    expect(column.listId).toBe("123");
    expect(column.customUrl).toBeUndefined();
  });

  it("カスタムURLではURLと選択中のアカウントが設定される", () => {
    const column = build({ pageType: "custom", customUrl: "https://x.com/a" });
    expect(column.customUrl).toBe("https://x.com/a");
    expect(column.accountId).toBe("acc-1");
  });

  it("外部URLではaccountIdがカラム自身のidになりカスタムCSS以外は既定値になる", () => {
    const column = build(
      { pageType: "external", customUrl: "https://example.com" },
      { isExternal: true },
    );
    expect(column.accountId).toBe("new-id");
    expect(column.customUrl).toBe("https://example.com");
    expect(column.settings).toEqual({
      ...DEFAULT_COLUMN_SETTINGS,
      customCSS: "body{}",
    });
  });

  it("外部URL以外ではグローバル設定の既定値が設定に引き継がれる", () => {
    expect(build().settings).toEqual({
      ...DEFAULT_COLUMN_SETTINGS,
      autoReloadEnabled: false,
      autoReloadInterval: 90,
      showCountdown: false,
      hideHeaderEnabled: true,
      hideTweetInputEnabled: false,
      showCustomMenu: true,
      scrollPosRestoreEnabled: false,
      customCSS: "body{}",
      smallImageEnabled: true,
      smallImageWidth: "40%",
      blurImageEnabled: true,
      blurImageAmount: "8px",
    });
  });

  it("表示名は前後の空白を除去し空ならundefinedになる", () => {
    expect(build({ label: "  仕事  " }).label).toBe("仕事");
    expect(build({ label: "   " }).label).toBeUndefined();
  });

  it("配置と大きさの固定値が設定される", () => {
    expect(build()).toEqual(
      expect.objectContaining<Partial<Column>>({
        id: "new-id",
        width: 350,
        order: 9999,
        gridRow: 1,
        heightMode: "auto",
      }),
    );
  });
});
