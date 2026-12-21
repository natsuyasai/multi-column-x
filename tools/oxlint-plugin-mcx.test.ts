import { describe, expect, it } from "vitest";
import plugin from "./oxlint-plugin-mcx.js";

type Node = Record<string, unknown>;

/** ルールの visitor に節点を 1 つ渡し、報告されたメッセージを返す */
function report(ruleName: string, nodeType: string, node: Node): string[] {
  const messages: string[] = [];
  const rule = (
    plugin.rules as Record<
      string,
      { create: (ctx: unknown) => Record<string, (n: Node) => void> }
    >
  )[ruleName];
  const visitor = rule.create({
    report: ({ message }: { message: string }) => messages.push(message),
  });
  visitor[nodeType]?.({ type: nodeType, ...node });
  return messages;
}

const id = (name: string) => ({ type: "Identifier", name });
const member = (name: string) => ({
  type: "MemberExpression",
  computed: false,
  property: { name },
});
const literal = (value: unknown) => ({ type: "Literal", value });

describe("pageType と external の直接比較を検出する", () => {
  it.each(["===", "!==", "==", "!="])(
    '変数 pageType %s "external" を検出する',
    (operator) => {
      expect(
        report("no-external-page-type-compare", "BinaryExpression", {
          operator,
          left: id("pageType"),
          right: literal("external"),
        }),
      ).toHaveLength(1);
    },
  );

  it('"external" が左辺でプロパティ参照が右辺でも検出する', () => {
    expect(
      report("no-external-page-type-compare", "BinaryExpression", {
        operator: "===",
        left: literal("external"),
        right: member("pageType"),
      }),
    ).toHaveLength(1);
  });

  it("external 以外の値との比較は検出しない", () => {
    expect(
      report("no-external-page-type-compare", "BinaryExpression", {
        operator: "===",
        left: id("pageType"),
        right: literal("home"),
      }),
    ).toEqual([]);
  });

  it("比較演算子以外は検出しない", () => {
    expect(
      report("no-external-page-type-compare", "BinaryExpression", {
        operator: "+",
        left: id("pageType"),
        right: literal("external"),
      }),
    ).toEqual([]);
  });

  it("pageType 以外の名前は検出しない", () => {
    expect(
      report("no-external-page-type-compare", "BinaryExpression", {
        operator: "===",
        left: id("kind"),
        right: literal("external"),
      }),
    ).toEqual([]);
  });
});

describe("日本語の直書きを検出する", () => {
  it.each([
    ["JSXText", { value: "保存" }],
    ["Literal", { value: "ひらがな" }],
    ["TemplateElement", { value: { raw: "カタカナ" } }],
  ])("%s の日本語を検出する", (nodeType, node) => {
    expect(report("no-japanese-literal", nodeType, node)).toEqual([
      "画面の文言は辞書（t()）を経由してください",
    ]);
  });

  it("英語の文字列と文字列以外のリテラルは検出しない", () => {
    expect(report("no-japanese-literal", "Literal", { value: "Save" })).toEqual(
      [],
    );
    expect(report("no-japanese-literal", "Literal", { value: 1 })).toEqual([]);
  });
});
