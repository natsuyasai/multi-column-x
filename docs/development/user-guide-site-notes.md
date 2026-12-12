# ユーザーガイドサイト（docs/.vitepress）開発ノート

`docs/guide/` を VitePress で GitHub Pages に公開している。ガイドの正本は `docs/guide/` 配下（英語版は `docs/guide/en/`）。サイト設定は `docs/.vitepress/config.mts`。

## ルール

- **公開範囲は `config.mts` の `srcDir: "guide"` 配下のみ。** `development/` `specs/` `superpowers/` など、それ以外の docs は srcDir の外なので公開されない。
- **ページを追加・改名・削除したら、両言語のサイドバーと `docs/guide/en/` を更新すること。** サイドバーは `config.mts` の locale ごと（`locales.root` / `locales.en`）の `themeConfig.sidebar` で管理している。
- 章間リンクは相対リンク（例 `./install`、節指定は `./columns#カラム個別設定`）で書く。
- `pnpm docs:build` はデッドリンクがあると失敗する（CI の `frontend` ジョブでも実行）。リンク切れの検出はこのビルドが担う。生成物 `docs/.vitepress/dist` / `cache` は git・prettier の対象外。
- デプロイは `.github/workflows/pages.yml`（`main` への push で `docs/**` 等が変わったとき、または手動実行）。
