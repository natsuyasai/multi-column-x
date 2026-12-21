---
description: "UIの新規作成・修正時に必ず参照するデザイン原則（アプリ向けに翻訳済み）"
user-invocable: true
argument-hint: "対象のコンポーネント名や画面"
---

# UI デザイン原則

React / SCSS で UI を新規作成・変更するときに従う。本アプリは**高密度のデスクトップ / Android UI**（TweetDeck スタイル）なので、LP 向けの一般則（最大幅の中央寄せ、大きなセクション余白、本文 16px、行間 1.6、44px 以上をデスクトップにも適用など）は**適用しない**。背景は `docs/development/ui-design-principles-notes.md`、rem と倍率は `docs/development/ui-scale-notes.md`。

`src/lib/uiDesign.contract.test.ts` が全 `*.module.scss` を自動で検査する（余白の倍数、最小文字、transition の時間、hover / active / focus-visible、`outline: none`、枠色、Android のタップ領域）。確認は `pnpm exec vitest run --project unit src/lib/uiDesign.contract.test.ts`。

## 規則

### 寸法・文字・動き

- 余白・サイズ・角丸の rem 値は 0.25rem の倍数（1px 以下のヘアラインを除く）。角丸は `t.$radius-sm|md|lg`
- 文字は `t.$font-size-*`（0.75 / 0.8125 / 0.875 / 1 / 1.125 / 1.25rem）だけを使う。丸めで折り返し・はみ出しが出ないか Story で確認する
- `transition` は `m.transition-base(...)`（150〜250ms）。`prefers-reduced-motion` は `src/index.css` のグローバルで担保しているので個別対応しない

### 色と階層

- 1 ダイアログの主 CTA は 1 つだけで、`--mcx-accent-fill` + `--mcx-text-on-accent`。副次は `--mcx-surface-muted` + `--mcx-border-strong`。破壊的操作は `--mcx-danger` 系（確認は `ConfirmDialog` の `variant="danger"`）
- フォーム部品・アウトラインボタンの枠は `--mcx-border-strong`。`--mcx-border` / `--mcx-border-subtle` は装飾の区切り線だけに使う
- 状態（成功 / 警告 / エラー / 選択中）は色だけで伝えず、アイコン・接頭ラベル・太さを併用する。影は `--mcx-shadow` だけ
- グループ内は近く、グループ間は `t.$space-4` 以上空ける。設定項目は既存のタブ / グループを維持する

### 操作とアクセシビリティ

- 押下要素には `:hover` / `:active` / `:focus-visible { @include m.focus-ring; }` / `:disabled`（または `[aria-disabled="true"]`）を定義する。`outline: none` を単独で書かない
- **Android のみ**、操作要素を 44px 以上（`m.android-tap-target`）、隣接ボタンの間隔を 8px 以上（`m.android-button-gap`）にする。チェックボックス / ラジオ / トグルは `label` 全体に適用し、`input` は拡大しない
- `aria-label` は i18n 経由で、ja / en の両方にキーを足す。タブは `role="tablist"` / `"tab"` + `aria-selected`、ナビの現在地は `aria-current`

### モーダルダイアログ

- `ModalDialog`（ネイティブ `<dialog>`）で作り、`className={styles.overlay}`、`aria-labelledby`（見出しの id は `useId()`）、`onEscape` を渡す。`.overlay` の先頭で `@include dm.modal-overlay;`。パネルの `div` に `role="dialog"` は付けない
- 初期フォーカスは `data-autofocus`（`autoFocus` は閉じた `<dialog>` では効かない）
- `useRestoreFocus` は `ModalDialog` が呼ぶ。`useEscapeKey` は非モーダル部品用。どちらもダイアログから直接呼ばない

## トークン・ミキシン

```scss
@use "../../styles/tokens" as t; // sass では @/ エイリアスを使わず相対パス
@use "../../styles/mixins" as m;
```

- `m.android-tap-target` は min-height と min-width の両方を設定する。**固定高さのバーの中と、すでに `min-width` を持つ要素（例: `MobileTabBar` の `.tab`）には使わない**（Android で縮む）。後者は `:global([data-platform="android"]) & { min-height: t.$tap-target-min; }` で高さだけ指定する
- `:global([data-platform="android"]) &` は CSS Modules 内でだけ有効

## 変えてはいけないもの

- **固定バーの高さ**: `ColumnHeader` の `.header`、TopBar の `$topbar-row-height`、`MobileTabBar` の `.tabBar`、`App.module.scss` の `.bottomScrollbar`（ネイティブ bounds と連動）。収まらなければ余白を詰める
- **配色トークンの値**、本文の文字サイズと行間、カラム WebView 内（x.com）のスタイル
- `src/index.css` の `:root[data-theme="…"]` ブロックに新規宣言を足さない（契約テストがパースする）。グローバル既定は色トークンブロックの**後**に書く
- `fs.*`（`_dialog-fullscreen`）ミキシンの padding 引数は、パネルの元の padding と一致させる
- `WhatsNewDialog` の `.notes`、`TabActionDialog` の `max-height` / `overflow-y`、`NoAccountsPrompt` の `width: min(...)`、`MobileTabBar` の `.menu` 横スクロールと `.tabs { min-width: 6.25rem }` は既知の対策なので消さない
- `src/App.css` は未使用。触らない

## 契約テストの例外

SCSS 側で直せないか（丸め、Android 配下の `min-height` 指定など）を先に検討する。固定バーのように本当に直せないときだけ、`src/test-utils/uiDesignRules.ts` の `GRID_EXEMPT` / `ANDROID_TAP_EXEMPT` に理由付きで足す。SCSS のコメントで散在させない。不要になったら削除する（陳腐化もテストが検知する）。

## Story とテストのヘルパ

Storybook は `src/index.css` を読まない（`--mcx-*` が未定義になる）。落とし穴の詳細は `ui-design-principles-notes.md`「Storybook の落とし穴」。

| ヘルパ                         | 使い方                                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/test-utils/storyTheme.ts` | `installThemeTokens()` で `--mcx-*` を有効化。固定高さを実測する play では `const restore = installAppReset();` を `try / finally` で使う                      |
| `src/test-utils/tapTargets.ts` | `const restore = setPlatform("android"); try { await expectTapTargets(canvasElement, 44); await expectAdjacentGap(canvasElement, 8); } finally { restore(); }` |
| `src/test-utils/a11y.ts`       | `expectAccessibleControls(container)`: 操作要素のアクセシブルネームを検査                                                                                      |
| `src/components/StatusMark/`   | `<StatusMark kind="success\|warning\|selected" />`。状態を色だけで伝えないための記号（`aria-hidden`）。意味は隣の本文に持たせる                                |

テーマ別の Story（`data-theme` の切替）は `src/components/MobileTabBar/MobileTabBar.stories.tsx` の `ThemeRoot` に倣う。
