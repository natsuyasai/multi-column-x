// プロジェクト独自ルール（ESLint の no-restricted-syntax の置き換え）
const JA = /[\u3040-\u30ff\u4e00-\u9fff]/;
const isEq = (op) => /^[=!]==?$/.test(op);
const isPageType = (n) =>
  (n.type === "Identifier" && n.name === "pageType") ||
  (n.type === "MemberExpression" &&
    !n.computed &&
    n.property.name === "pageType");
const isExternal = (n) => n.type === "Literal" && n.value === "external";

export default {
  meta: { name: "mcx" },
  rules: {
    "no-external-page-type-compare": {
      create(context) {
        return {
          BinaryExpression(node) {
            if (!isEq(node.operator)) return;
            if (
              (isPageType(node.left) && isExternal(node.right)) ||
              (isExternal(node.left) && isPageType(node.right))
            ) {
              context.report({
                node,
                message:
                  'pageType と "external" の直接比較ではなく isExternalColumn（@/lib/columnKind）を使ってください',
              });
            }
          },
        };
      },
    },
    "no-japanese-literal": {
      create(context) {
        const message = "画面の文言は辞書（t()）を経由してください";
        return {
          JSXText(node) {
            if (JA.test(node.value)) context.report({ node, message });
          },
          Literal(node) {
            if (typeof node.value === "string" && JA.test(node.value))
              context.report({ node, message });
          },
          TemplateElement(node) {
            if (JA.test(node.value.raw)) context.report({ node, message });
          },
        };
      },
    },
  },
};
