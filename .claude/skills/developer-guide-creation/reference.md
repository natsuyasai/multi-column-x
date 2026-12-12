# 開発者ガイド 部品・データ形式・検査 リファレンス

`docs/developer-guide/` を再作成するときの仕様。削除前の実装を基にしている。**共通部品の実装そのものは git 履歴に残っている**（取り出し方は `SKILL.md`「削除前の原本の取り出し」）。この文書は、その仕様と、書き換えるときの拠り所（マークアップ・データ形式・挙動）をまとめたもの。

## 1. 制約

- 外部ライブラリ・CDN・Web フォント・ES module・`fetch()` は**使わない**。`file://` でブラウザに直接開ける（サーバー不要）こと。`<script src>` のクラシックスクリプトのみ。
- localStorage は必ず try/catch で包み、使えなくても表示は壊さない（`common.js` の `storeGet/Set/Remove`）。
- ページ固有の CSS は原則書かない。部品が足りなければ `common.css` / `common.js` を拡張し、**全ページ**の表示を確認する。
- ガイドは VitePress の公開対象外（`docs/.vitepress/config.mts` の `srcDir: "guide"` により `docs/guide/` のみ公開）。公開ユーザーガイドとは別物。
- 日本語で書く。

## 2. ファイル構成

```
docs/developer-guide/
  index.html react.html rust.html android.html inject.html howto.html
  assets/common.css                 ← 履歴から取り出す、または本書の仕様から実装
  assets/common.js                  ← 履歴から取り出す、または本書の仕様から実装
  assets/data/index.js              ← templates/data-index.js をコピー（索引ブロックは build-index.mjs が生成）
  assets/data/index-page.js         index ページのデータ（ファイル名だけ `index.js` と衝突するため別名）
  assets/data/react.js rust.js android.js inject.js howto.js
```

- 読み込み順（各 HTML の `</body>` 直前、`defer` なし）: `assets/data/index.js` → `assets/data/<page>.js` → `assets/common.js`。
- `common.js` は `window.MCX_DATA.index` が未定義なら、自身の `src` を基に `data/index.js` を動的に読み込んでから初期化する（`boot()`）。通常は HTML が `index.js` を先に読むので動的読込は保険。
- `data/*.js` はクラシックスクリプトなので、トップレベルの `const` はページ内の他スクリプトと名前が衝突しうる。**1 ページで読む data ファイルは `index.js` + 自ページ分のみ**で、定数名（`INJ`, `NOTES`, `ANDROID_DIR` など）は自ページの data にだけ置く。

## 3. ページ骨格

`templates/page-skeleton.html` を参照（全ページ共通）。要点:

- `<meta name="mcx-synced-commit" content="<短縮ハッシュ>">` は**全ページ同値**（どのコミット時点のコードに合わせて書いたかを示す）。
- `<body data-page="index|react|rust|android|inject|howto">` はヘッダーナビの現在地表示に使う。
- 骨格は `#mcx-header`（common.js がナビ・検索・テーマボタンを描画）→ `.layout`（`nav#mcx-toc` が目次、`main#content` が本文）→ `aside#mcx-detail[hidden]`（詳細パネル）。
- 目次は `#content` 内の `h2[id], h3[id]` から自動生成される。**id の無い見出しは目次・横断検索から漏れる**。`<section>` に id を付けても無効（見出し要素に付ける）。`<section>` 自体は id なしで、h2 単位に `<section>` で包む。

## 4. データ（`window.MCX_DATA`）

各 `assets/data/<page>.js` の冒頭は次の形（上書きせず `Object.assign` で追記する）:

```js
// <page> ページのデータ
window.MCX_DATA = window.MCX_DATA || { flows: {}, catalogs: {}, details: {} };

const SRC = "src/"; // ページ内の共通プレフィックスは const で

Object.assign(window.MCX_DATA.flows, {/* "<page>.<name>": flow */});
Object.assign(window.MCX_DATA.catalogs, {/* "<page>.<name>": catalog */});
Object.assign(window.MCX_DATA.details, {/* "<page>.<name>": detail */});
```

- id はページ接頭辞付き（`react.startup`、`rust.commands`。index ページは `index.*`）で衝突を避ける。
- `window.MCX_DATA.index` は `data/index.js` 専用（見出し索引。後述）。

### 4.1 detail（構成図ノード・全体検索の対象）

```js
"react.store": {
  title: "store/useAppStore.ts",          // パネルの見出し
  layer: "react",                          // react | rust | android | inject | common（バッジ色）
  summary: "1〜2 文で役割。",              // 省略可（プレーンテキスト）
  body: "<p>HTML 可。責務・入出力・状態・注意点</p>", // 省略可（HTML）
  files: ["src/store/useAppStore.ts"],     // リポジトリルートからの相対パス（存在必須）。`dir/` と `*` / `**` のグロブ可
  docs: ["../development/settings-file-crash-safety-notes.md"], // 関連資料（docs/developer-guide/ からの相対リンク。存在必須）
  related: ["react.app"],                  // 他の detail id（存在必須。クリックで切替）
}
```

### 4.2 flow（シーケンス図）

```js
"index.startup": {
  title: "アプリ起動〜カラム表示",
  description: "起動からカラム表示までの流れ",     // 省略可
  actors: [
    { id: "rs", label: "Rust (lib.rs setup)", layer: "rust" },   // id は flow 内で一意の短い文字列
    { id: "ui", label: "React (App)", layer: "react" },
  ],
  steps: [
    { from: "rs", to: "rs", label: "設定ファイル検査・復旧", detail: "<p>…</p>", files: ["src-tauri/src/lib.rs"] },
    { from: "ui", to: "rs", label: "invoke('load_settings')", kind: "invoke", detail: "…" },
    { from: "rs", to: "ui", label: "emit('xxx')", kind: "event" },
  ],
}
```

- `kind`: `call`（既定・実線）/ `invoke`（実線・アクセント色）/ `event`（破線・橙）/ `return`（点線）。`from === to` は自己ループ。
- `from` / `to` は `actors[].id` のいずれか（未定義だと検査エラー、画面にも「執筆ミス」表示）。
- `detail` は HTML。`files` は存在必須。ステップ数は 4〜11 程度に収める。アクター数は 2〜6 程度（1 アクター = 横 180px）。

### 4.3 catalog（検索・絞り込み可能な一覧）

```js
"rust.commands": {
  title: "Tauri コマンド一覧（build.rs の AppManifest 全件）",
  columns: [
    { key: "name", label: "コマンド", code: true },   // code:true は <code> で表示。先頭列が全体検索の見出し、2 列目が副題になる
    { key: "summary", label: "概要" },
    { key: "area", label: "領域" },
    { key: "platform", label: "対象" },
  ],
  filters: [{ key: "area", label: "領域" }, { key: "platform", label: "対象" }], // 値は items から自動収集してチップ化。空配列可
  items: [
    {
      name: "load_settings", summary: "設定ファイルを読み込む", area: "設定", platform: "共通",
      detail: "<p>引数・戻り値・呼び出し元など（HTML）</p>",   // 省略可。行クリックで展開
      files: ["src-tauri/src/commands/settings.rs"],           // 省略可。存在必須
    },
  ],
}
```

- 値は文字列（HTML は `esc` されるのでタグは書かない。`detail` だけ HTML）。`filters` のキーに対応する値が無い項目は、どのチップでも絞り込みの対象外（値の無い項目はチップ選択時に消える）。
- `rust.commands` の `name` は `build.rs` の AppManifest の `.commands(&[...])` と一致させる（`check-guide.mjs` が差分を警告）。

### 4.4 見出し索引（`MCX_DATA.index`）

`data/index.js` にだけ置く、全ページの h2 / h3 の一覧。ヘッダー全体検索が**他ページ**の見出しを引くために使う。

```js
window.MCX_DATA.index.push(
  { page: "react", id: "state", title: "詳細設計: 状態管理", level: 2 },
  // …
);
```

- **手で編集しない**。`// <mcx-index:begin> build-index.mjs が生成（手で編集しない）` と `// <mcx-index:end>` の間を `scripts/build-index.mjs` が全 HTML の h2 / h3（`<hN ... id="...">`）から再生成する。ページ順は `index, react, rust, android, inject, howto`。
- 見出しを追加・変更・削除したら必ず再生成する（`check-guide.mjs` が h2 の漏れをエラー、h3 の漏れを警告にする）。

## 5. 部品（`common.js` が提供）

### 5.1 ヘッダー・ナビ・全体検索（`#mcx-header`）

- common.js が `#mcx-header` の中身を生成: タイトルリンク「MCX 開発者ガイド」（`index.html`）、`nav.hd-nav`（6 ページへのリンク。現在ページに `aria-current="page"`）、検索ボックス `#mcx-search`（`type=search`、`aria-label="全体検索"`）、結果ボックス `#mcx-search-results`、目次トグル `#mcx-toc-toggle`（狭い画面用）、テーマボタン `#mcx-theme`。ページ一覧の定義は `common.js` の `PAGES` 配列（id / href / label。ページを増減したらここと build-index の `PAGE_ORDER` を直す）。
- 検索対象（`collectSearchEntries`）: ①自ページの `h2[id], h3[id]`（kind=見出し、`#id` へ移動）、②自ページの catalog の全項目（kind=一覧、title=先頭列、sub=一覧名 / 2 列目。クリックで該当 catalog へスクロールして項目を展開）、③`MCX_DATA.details` 全件（kind=詳細、クリックで詳細パネルを開く）、④`MCX_DATA.index` のうち自ページで未収録のもの（他ページの見出し。他ページなら `<page>.html#<id>` へ遷移）。
- 検索語は空白区切りの全語を含む（AND、大文字小文字無視）。最大 40 件。入力ごとに再描画、フォーカス時に索引を取り直す。結果は `a.sr-item`（`.sr-kind` バッジ + タイトル + `<small>` 副題）。`Esc` で閉じてフォーカスを外す、`↓` で最初の結果へ、枠外クリックで閉じる。

### 5.2 テーマ切替

- ボタン `#mcx-theme` が `auto → light → dark` を循環。ラベルは「テーマ: 自動/ライト/ダーク」。localStorage キー `mcx-guide:theme`（値 `auto|light|dark`、既定 `auto`）。
- `auto` は `<html>` の `data-theme` 属性を外し OS 設定（`prefers-color-scheme`）に従う。`light` / `dark` は `data-theme` を設定。CSS は `:root`（ライト）、`@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {…} }`、`:root[data-theme="dark"]`（同値）の 3 か所に同じトークンを定義（削除前の `assets/common.css` 参照）。
- 初期化時（`boot`）に保存済みテーマを即適用（ちらつき防止のため `init` より先）。

### 5.3 目次（`#mcx-toc`）

- `#content` の `h2[id], h3[id]` から入れ子 `ul` を生成（h2 の下に直後の h3 がぶら下がる）。現在位置の見出し（`getBoundingClientRect().top < 100` の最後のもの）のリンクに `.active`（スクロールで rAF 間引き更新）。
- 幅 900px 未満（`matchMedia("(max-width: 899px)")`）では `data-collapsed="true"` で折りたたみ、`#mcx-toc-toggle`（`aria-expanded`）で開閉。

### 5.4 用語ツールチップ

`<span class="term" data-term="説明文">語</span>`。`tabindex=0` を自動付与。mouseenter / focus / click で `div.term-tip[role=tooltip]` を `body` に追加（語の下、画面端に収まるよう左位置を補正）、mouseleave / blur / 外側クリックで除去。

### 5.5 クリック可能な構成図（diagram）

```html
<div class="diagram" data-diagram>
  <div class="dg-group" data-layer="react">
    <div class="dg-title">メインウィンドウ（React）</div>
    <button class="dg-node" data-detail="react.app">App.tsx</button>
  </div>
  <div class="dg-arrow" data-label="invoke / event">⇅</div>
  <div class="dg-group" data-layer="rust">…</div>
</div>
```

- HTML/CSS の箱（SVG は使わない）。`.dg-node[data-detail=ID]` クリックで `MCX_DATA.details[ID]` を詳細パネルに表示し、`aria-pressed="true"` で選択表示（同じノードを再クリックで閉じる）。`data-layer` で色分け（react=青 / rust=橙 / android=緑 / inject=紫 / common=灰。CSS 変数 `--lc` / `--lb`）。`.diagram.dg-row`（横並び）、`.dg-group.dg-col`（縦積み）。
- `#content` 内の全 `[data-detail]` にクリックを付ける。未定義 id は画面にも「執筆ミス」を出す。

### 5.6 詳細パネル（`#mcx-detail`）と `#detail=<id>` ディープリンク

- 右固定の `aside`（幅 `min(460px, 100vw)`、ヘッダー直下から下端）。`role="dialog"` + `aria-label=title`。内容: 層バッジ + `h3` タイトル + 閉じる `button[data-close]`（×）/ `.dp-summary` / `.dp-body`（`body` HTML）/「関連ファイル」（`files` を `code.path` リスト）/「関連資料」（`docs` をリンク）/「関連」（`related` を `button[data-related]`。クリックで別 detail に切替、題は相手の `title`）。
- 開くと閉じるボタンへフォーカス、閉じると開いた要素へフォーカスを戻す（`panelOpener`）。`Esc` で閉じる。幅 900px 未満では全画面シート。
- `<ページ>.html#detail=<id>` で開いた状態で表示（`openFromHash`。`hashchange` にも追従）。`#detail=` 以外のハッシュは通常のアンカーとして `scrollIntoView`。
- 他ページから詳細を指す本文リンクは `<a href="rust.html#detail=rust.acl">`（`check-guide.mjs` が id の存在を検査）。

### 5.7 フロー（シーケンス図のステップ再生）

```html
<div class="flow" data-flow="index.startup"></div>
```

common.js が `.flow` 内に生成: `.fl-title` / `.fl-desc` / `.fl-scroll`（SVG を横スクロール）/ `.fl-ctrl`（`⏮ 最初` `◀ 前` `▶ 再生`（再生中は `⏸ 停止`）`次 ▶` + `.fl-count` ステップ n / m）/ `.fl-detail`（現在ステップの「n. label」+ `detail` HTML + `files`）。

- レイアウト（擬似コード）: アクターは左から等間隔の縦ライフライン（1 レーン 180px、ヘッダー高 40px）。ステップ y 座標は 36px 刻み（ラベルの折り返し行数ぶん 14px ずつ増える。日本語は 1 文字 12px・ASCII 6.8px で幅を概算して折り返す）。矢印は `from→to` の水平線 + 矢じり（ラベルは中央上）。自己ループは右へ張り出す小さなコ字（`h34 v22 h-34`）。ステップ番号は矢印の左端付近。
- 状態: 現在ステップ `.current`（強調・太線）、過去 `.done`、未来は薄い（opacity 0.3）。両端アクターに `.on`（太枠）。SVG の `.fl-step` クリックでそのステップへジャンプ。
- 再生: 1.8 秒間隔（`FLOW_INTERVAL_MS`）。最後まで進むと停止、最後で再生を押すと最初から。コマ送りボタンは再生を止める。
- キーボード: `.flow` 自体が `tabindex=0`、フォーカス時に `←` / `→` でステップ移動（再生停止）。`aria-label="<title>（←/→ でステップ移動）"`、カウント・詳細は `aria-live="polite"`。
- 検証: ステップが未定義アクターを指す場合は描画せず「執筆ミス」表示。

### 5.8 一覧（catalog）

```html
<div class="catalog" data-catalog="rust.commands"></div>
```

common.js が生成: タイトル / 検索ボックス `.cat-search`（`type=search`）/ フィルタチップ `.chip[data-fk][data-fv][aria-pressed]`（同一キー内 OR・キー間 AND・複数選択可）/ 件数 `n / m 件` / 表 `.cat-table`（行 `.cat-row[tabindex=0][aria-expanded]`）。

- 検索: 空白区切りの全語を含む行のみ（全列値 + `detail` のテキスト + `files` を連結して小文字化した文字列に対する部分一致）。0 件なら「該当する項目がありません」。
- 行クリック / `Enter` / `Space` で行の直下に `detail` と `files` を展開（再度で閉じる、フォーカス維持）。リンク（`a`）のクリックは展開しない。
- 全体検索から開くとき（`reveal`）は検索語とチップをリセットし、その項目を展開してスクロール（中央）。

### 5.9 チェックリスト（howto）

```html
<ol class="checklist" data-checklist="howto.add-command">
  <li>
    <b>build.rs の AppManifest にコマンド名を追加</b>
    <div class="ck-body">
      説明・<code class="path">src-tauri/build.rs</code>
    </div>
  </li>
</ol>
```

- 各 `li` の先頭に `input[type=checkbox][aria-label="手順 n 完了"]` を挿入。チェックで `li.done`（打ち消し線・薄く）、直後の `.ck-bar` に `progress` + 「n / m」+「リセット」ボタン。見出し番号は CSS カウンタ（`b::before`）で自動。
- 保存: localStorage キー `mcx-guide:checklist:<data-checklist の値>`、値は `{ "<index>": true, … }` の JSON。リセットでキー削除。`data-checklist` の値は全ページで一意（重複は執筆ミス表示 + 検査エラー）。

### 5.10 タブ（desktop / Android などの書き分け）

```html
<div class="tabs">
  <div class="tab" data-tab="desktop" data-label="デスクトップ">…</div>
  <div class="tab" data-tab="mobile" data-label="Android">…</div>
</div>
```

`:scope > .tab` の直下 div をタブにし、先頭に `div.tab-bar[role=tablist]`（`button.tab-btn[role=tab][aria-selected]`）を挿入。既定は先頭タブ。ボタンは `←` / `→` で循環移動、非選択タブは `hidden`、`tabIndex` は選択中のみ 0。状態は保存しない。

### 5.11 CSS のみの部品

- 注意書き `<div class="callout note|tip|warn|danger"><b>見出し</b><p>…</p></div>`（`note` 既定）
- 折りたたみ `<details><summary>…</summary>…</details>`
- ファイルパス `<code class="path">src/App.tsx</code>`（**存在するパスのみ**。`:行番号` 末尾と `*` / `**` グロブは可。検査対象）
- 層バッジ `<span class="badge" data-layer="rust">Rust</span>`、`<span class="badge warn">要確認</span>`
- リード文 `<p class="lead">`、表は素の `<table>`（`common.css` で整形、横スクロール）、`<dfn>` は太字
- 関連資料リンク `<a href="../development/xxx.md">`（相対パスで存在すること）

### 5.12 執筆ミスの可視化

`warnAuthor`: 未定義の `data-detail` / `data-flow` / `data-catalog`、重複 `data-checklist`、フローの未定義アクターを、`console.error` と画面上の赤い `.mcx-warning[role=alert]` で出す。ブラウザで各ページを開いて赤い警告とコンソールエラーが無いことを確認する。

## 6. スタイル（`common.css`）

- 色トークン（`--bg --fg --border --accent` ほか、層色 `--c-react/rust/android/inject/common` と背景色版、`--note/--tip/--warn/--danger`）をライト・ダークで定義。ヘッダー高 `--header-h: 56px`。
- `.layout` は 2 カラム Grid（目次 250px + 本文、最大幅 1280px、本文 860px）。900px 未満は 1 カラム。印刷用スタイルなし。`prefers-reduced-motion` ではスムーススクロール無効。
- 寸法は px で書かれている（このガイドは Tauri アプリの UI ではないので、アプリの「UI は rem」規約の対象外）。

## 7. 検査（`scripts/check-guide.mjs`）

リポジトリルートで `node .claude/skills/developer-guide-creation/scripts/check-guide.mjs [--json]`。node 標準モジュールのみ。`docs/developer-guide/*.html`（`_` 始まりを除く）と `assets/data/*.js`（`vm` サンドボックスで評価。評価失敗は `data` エラー）を読む。出力は `(検査名) 場所: 内容`、`[エラー]` があると終了コード 1、`[警告]` のみなら 0。

| 検査名     | 重大度 | 内容                                                                                                                                                                                                                                                                                                                                     |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`     | エラー | data ファイルの評価に失敗                                                                                                                                                                                                                                                                                                                |
| `path`     | エラー | リポジトリ内に存在しないパス。対象: HTML 内の `<code class="path">`、details の `files` と `body` 内の `code.path`、flows の各ステップの `files` と `detail` 内の `code.path`、catalogs の各項目の `files` と `detail` 内の `code.path`。末尾の `:行` は除去、`*` / `**` はグロブ（1 件でも一致すれば存在）、末尾 `/` はディレクトリ必須 |
| `link`     | エラー | ①同一ページ内の id 重複（`\sid="…"`）。②`href` / `src` のリンク先ファイルが存在しない（外部 URL・`mailto:`・`#` 単体は除外）。③`*.html#<id>` のアンカーが対象ページに無い（`#detail=<id>` は `details` に id があるか）。details の `docs` と `body` 内リンクも同様                                                                      |
| `ref`      | エラー | HTML の `data-detail` / `data-flow` / `data-catalog` が data に未定義。`data-checklist` のページ間重複。details の `related` の参照先不在。flow の `from` / `to` が `actors` に無い                                                                                                                                                      |
| `meta`     | エラー | `mcx-synced-commit` meta の欠落、ページ間の値の不一致                                                                                                                                                                                                                                                                                    |
| `commands` | 警告   | `rust.commands` catalog と `src-tauri/build.rs` の AppManifest（`.commands(&[...])`、`//` コメント除去後に解析）の差分（ドキュメントに無いコマンド / build.rs に無いコマンド）。解析不能なら警告。コマンド差分は**ガイドが古い印**なので 0 件にする                                                                                      |
| `index`    | エラー | `MCX_DATA.index` の `page#id` がページに存在しない / `id` の無い h2・h3 がある / h2 が索引に未登録                                                                                                                                                                                                                                       |
| `index`    | 警告   | h3 が索引に未登録（任意だが再生成で解消するので 0 にする）                                                                                                                                                                                                                                                                               |

注意: 検査は存在・整合しか見ない。内容が現状のコードと合っているか（コマンドの引数、イベントの発火元、フローの順序、数値）は、執筆時にコードで確認する。

## 8. 見出し索引の生成（`scripts/build-index.mjs`）

`node .claude/skills/developer-guide-creation/scripts/build-index.mjs`（リポジトリルート）。`docs/developer-guide/<page>.html`（存在するものだけ）の `<h2|h3 ... id="...">` を抽出し（タグ除去・実体参照のデコード・空白正規化）、`assets/data/index.js` の begin / end マーカー間を `window.MCX_DATA.index.push(...)` で置換する。`assets/data/index.js` が無いと分かりやすいエラーで終了する（`templates/data-index.js` をコピーしてから実行）。`index.js` を書き換えるだけなので、実行後は prettier を通す（生成直後の整形は prettier と異なる）。

## 9. 書くときの正確性ルール

- 調査は `codegraph explore "<シンボル名や質問>"`（`.codegraph/` がある場合）を最初に使い、必要最小限のファイルだけ読む。`docs/development/*.md`・`CLAUDE.md`・`README.md` は一次資料として活用する。
- 記載するファイルパス・コマンド名・イベント名・型名は**実在を確認したものだけ**。確認できない事項は書かないか、`<span class="badge warn">要確認</span>` を付ける。推測で書かない。確認できたら外す（`grep -rn "要確認" docs/developer-guide`）。
- desktop / mobile（`#[cfg(desktop)]` / `#[cfg(mobile)]`）で実装が異なる箇所は両方を書き分ける（`tabs` 部品が便利）。
- 外部設計（責務・IF）と詳細設計（役割・状態・設計判断・落とし穴）を書き、**コードをなぞる逐行説明はしない**。詳細が `docs/development/*.md` にあるものは要約してリンクする。
