---
paths:
  - "src/App.tsx"
  - "src/lib/gridLayout.ts"
  - "src/services/columnWebview.ts"
  - "src/components/AppColumnArea/**"
---

# カラムの配置

- カラムは `gridRow` / `gridCol` でマトリクス配置する。子 WebView は OS ネイティブウィンドウなので、CSS `z-index` でダイアログの下に隠せない
- ネイティブ bounds に使う高さは `src/lib/gridLayout.ts` の rem 定数 + `remToPx` を使い、SCSS の同値と一致させる（`gridLayout.contract.test.ts` が検証する）

詳細: `docs/development/column-layout-notes.md`、`docs/development/ui-scale-notes.md`
