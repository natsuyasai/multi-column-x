<p align="center">
  <img src="src-tauri/icons/128x128.png" alt="Multi Column X アイコン" width="128" height="128">
</p>

<h1 align="center">Multi Column X</h1>

<p align="center">
  TweetDeck スタイルの Twitter/X クライアント。<br>
  複数アカウント・複数カラムを同時に並べて表示できる、Tauri v2 製のデスクトップ / Android アプリ。
</p>

<p align="center">
  <a href="https://github.com/natsuyasai/multi-column-x/actions/workflows/ci.yml"><img src="https://github.com/natsuyasai/multi-column-x/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/natsuyasai/multi-column-x/releases/latest"><img src="https://img.shields.io/github/v/release/natsuyasai/multi-column-x" alt="Release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20Android-blue" alt="Platforms">
  <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white" alt="Tauri v2">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white" alt="Rust">
</p>

<p align="center">
  <a href="https://github.com/natsuyasai/multi-column-x/releases/latest">ダウンロード</a> ·
  <a href="https://natsuyasai.github.io/multi-column-x/">利用ガイド</a> ·
  <a href="docs/development/README.md">開発ノート</a> ·
  <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="docs/guide/images/windows-app-screen.png" alt="Windows でのアプリ画面" height="480">
  <img src="docs/guide/images/android-app-screen.png" alt="Android でのアプリ画面" height="480">
</p>

## 特長

- **マルチアカウント対応** — アカウントごとに独立したセッション（Cookie）を保持
- **カラムレイアウト** — ホーム・通知・検索・リスト・カスタム URL・投稿専用・外部 URL（アカウント非依存）を任意の数だけ並べて表示
- **グリッドレイアウト** — `gridRow` / `gridCol` でカラムをマトリクス状に配置。列内での縦積みに対応
- **カラム設定** — 各カラムごとに自動更新間隔・ヘッダー非表示・カスタム CSS を設定可能
- **自動更新** — 設定した間隔で自動リロード。スクロール中は更新をスキップ。ツールバーの「全更新」で全カラムを一括更新
- **前回の境目へ戻るボタン** — ホームカラムで自動更新により新着が入った際、更新前の先頭（既読との境目）へワンタップで戻れる
- **メディアポップアップ** — 画像・動画リンクを別ウィンドウで開く
- **動画長押しメニュー** — カラム上の動画を長押し（PC は右クリック）でポップアップ表示・ダウンロード
- **リンクポップアップ** — 任意の URL を専用ウィンドウで開く
- **ツイート投稿ウィンドウ** — TopBar / モバイルタブバーからツイート作成ウィンドウを開く
- **ポップアップセッション切替** — ポップアップウィンドウのアカウントをその場で切り替え
- **カスタムコンテキストメニュー** — WebView 右クリックメニューを拡張
- **動画自動再生停止** — ページ読み込み時に動画の自動再生を停止
- **NG ワード / ホワイトリスト** — カラム別・グローバルの NG ワードでタイムラインをフィルタ、ホワイトリスト指定時は該当ワードを含む投稿のみ表示
- **リポスト非表示** — 指定ユーザーのリポストをカラム別・グローバルで非表示
- **通知ページのヘッダー非表示** — 通知カラムの設定リンクを含むヘッダーを自動的に非表示
- **画像の縮小・ぼかし表示 / 広告非表示** — カラムごとのタイムライン表示調整
- **Grok ボタン非表示** — ポスト内の Grok ボタンを全体設定で非表示
- **新着バッジ・デスクトップ通知** — カラムごとの新着件数バッジ、通知カラムのデスクトップ通知
- **API レート制限モニター** — X 内部 API のレート制限状況をツールバーのポップオーバーに表示
- **キーボードショートカット** — 投稿・カラム追加・カラム 1-9 ジャンプなど（カラム WebView フォーカス中も有効）
- **テーマ切替** — ダーク / ライト / システム連動
- **多言語対応** — 日本語 / 英語（既定は OS の言語に追従）
- **バックアップ／リストア** — 設定・カラム構成をファイルに書き出し、別の端末や再インストール後に復元
- **ブラウザ拡張機能** — Chrome 拡張をカラムに読み込む（Windows のみ）
- **プリセット** — カラム構成の保存・切り替え（デスクトップ）
- **TopBar ナビゲーション** — 横方向ツールバーでカラム追加・アカウント管理・設定を操作、ドラッグ＆ドロップでカラムを列単位に並び替え（デスクトップ）
- **自動アップデート** — GitHub Releases からの更新確認・適用と What's New 表示（Windows / Linux AppImage / Android APK。Linux の deb 版は手動更新）
- **クラッシュ自動復旧** — Linux の WebProcess クラッシュを検知してカラム WebView を自動再生成
- **Android 対応** — モバイルタブバー UI・スワイプバーでカラムを切り替え表示、広い画面（タブレット・横向き）では複数カラム同時表示（2〜6 列）にも対応

## ダウンロード・インストール

[最新リリースのページ](https://github.com/natsuyasai/multi-column-x/releases/latest) の **Assets** から、OS に合ったファイル（Windows は `.exe`、Linux は `.AppImage`、Android は `.apk`）をダウンロードして実行してください。

| OS      | 配布物         |
| ------- | -------------- |
| Windows | インストーラ   |
| Linux   | AppImage / deb |
| Android | APK            |

インストール手順や初回セットアップの詳細は [利用ガイド](https://natsuyasai.github.io/multi-column-x/install) を参照してください。インストール後は、アプリ内の自動アップデートで最新版に更新できます。

## 使い方

1. アカウントを追加する（ツールバーの「アカウント」→「＋ アカウントを追加」→ X にログイン）
2. カラムを追加する（ツールバーの「カラム追加」でアカウントとページタイプを選択）
3. グリッド配置・自動更新・NG ワードなどを必要に応じて設定する

画面の見方・設定項目・ショートカット・Android での操作・FAQ は [利用ガイド](https://natsuyasai.github.io/multi-column-x/) にまとめています。

## 技術スタック

| 層             | 技術                            |
| -------------- | ------------------------------- |
| フロントエンド | React 19 + TypeScript + Vite    |
| スタイル       | SCSS Modules                    |
| 状態管理       | Zustand                         |
| バックエンド   | Rust + Tauri v2                 |
| 設定永続化     | tauri-plugin-store v2           |
| テスト         | Vitest + @testing-library/react |

## 開発

### 必要なもの

- [Node.js](https://nodejs.org/) 22 以上
- [pnpm](https://pnpm.io/ja/installation) 12.26.0（`package.json` の `packageManager` に合わせる。`corepack enable` か公式の手順で導入）
- [Rust](https://rustup.rs/) / Cargo
- [Tauri の前提条件](https://tauri.app/start/prerequisites/)（WebView2 など）

Windows で Cargo が見つからない場合は、PATH に `%USERPROFILE%\.cargo\bin`（`CARGO_HOME` を設定している場合はその `bin`）を追加してください。Windows で Android 版をビルドする場合は、プロジェクトと `CARGO_HOME` を同じドライブに置いてください（[理由と移行手順](docs/development/android-notes.md#プロジェクトと-cargo_home-は同じドライブに置く)）。

### セットアップと起動

```bash
pnpm install
pnpm tauri:dev
```

### ビルド

```bash
pnpm tauri:build             # リリースビルド
pnpm tauri:build:debug       # デバッグビルド
pnpm tauri:android:build     # Android ビルド
```

### テスト・品質チェック

```bash
pnpm test                    # Vitest 単体テスト
pnpm test:property           # fast-check プロパティテスト
pnpm test:story              # Storybook play function（chromium）
pnpm lint                    # ESLint
pnpm typecheck               # tsc --noEmit
pnpm lint:rust               # cargo clippy（-D warnings）
pnpm build:inject && cargo test --manifest-path src-tauri/Cargo.toml   # Rust 単体テスト（inject の成果物が必要）
```

## ドキュメント

| ドキュメント                                                          | 内容                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [利用ガイド](https://natsuyasai.github.io/multi-column-x/)            | アプリの使い方（利用者向け）                                                                  |
| [開発者ガイド](docs/developer-guide/index.html)                       | 全体像・各層の設計・機能追加レシピ（初めての開発者向け。ブラウザで開くインタラクティブ HTML） |
| [開発ノート一覧](docs/development/README.md)                          | 設計判断・落とし穴・仕様の背景（開発者向け）                                                  |
| [プロジェクト構成](docs/development/project-structure.md)             | `src/` / `src-tauri/` / Android Kotlin 層のファイル構成                                       |
| [Tauri コマンド一覧](docs/development/tauri-commands.md)              | アプリ独自コマンドと ACL 更新ルール                                                           |
| [アーキテクチャ上の注意点](docs/development/architecture-overview.md) | WebView・remote capability・更新セキュリティ・条件コンパイル                                  |
| [Linux カラム WebView 仕様](docs/development/linux-column-spec.md)    | 配置・クリッピング・クラッシュ対策・GStreamer 同梱                                            |
| [CLAUDE.md](CLAUDE.md)                                                | 開発ガイドライン・アーキテクチャ上の制約                                                      |
