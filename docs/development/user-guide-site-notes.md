# ユーザーガイドサイト（docs/.vitepress）開発ノート

`docs/guide/` を VitePress で GitHub Pages に公開している。ガイドの正本は `docs/guide/` 配下（英語版は `docs/guide/en/`）。サイト設定は `docs/.vitepress/config.mts`。

## ルール

- **公開範囲は `config.mts` の `srcDir: "guide"` 配下のみ。** `development/` `specs/` `superpowers/` など、それ以外の docs は srcDir の外なので公開されない。
- **ページを追加・改名・削除したら、両言語のサイドバーと `docs/guide/en/` を更新すること。** サイドバーは `config.mts` の locale ごと（`locales.root` / `locales.en`）の `themeConfig.sidebar` で管理している。
- 章間リンクは相対リンク（例 `./install`、節指定は `./columns#カラム個別設定`）で書く。
- `pnpm docs:build` はデッドリンクがあると失敗する（CI の `frontend` ジョブでも実行）。リンク切れの検出はこのビルドが担う。生成物 `docs/.vitepress/dist` / `cache` は git・prettier の対象外。
- デプロイは `.github/workflows/pages.yml`（`main` への push で `docs/**` 等が変わったとき、または手動実行）。

## 動く図（自動更新のタイミング）

- 「自動更新のタイミング」ページの図は Vue コンポーネント `docs/.vitepress/components/AutoReloadTimingDemo.vue`（日英の `.md` から `<script setup>` で import し、`lang` を渡す）。描画と再生だけを持ち、計算は書かない。
- 計算は `src/lib/autoReloadTimingSimulation.ts`（アプリのスケジューラと同じ手順を仮想の時計で再現する純関数）を共有する。`config.mts` の `vite.resolve.alias` で `@/` を `src` に向けているので、コンポーネントは `@/lib/...` と `@/locales/...`（「待機」「揺らぎあり」「厳密」の語を辞書から取る）を import できる。
- ガイドのビルドに混ざるため、`src/lib/autoReloadScheduler.ts` などの import 連鎖に react / tauri / store の値の import を足さないこと（`pnpm docs:build` が失敗する）。
- `src/lib/**` と `src/locales/**` が変わったときも Pages が更新されるよう、`.github/workflows/pages.yml` の `paths` に入れている。計算の定数だけを変えたリリースでも図が追従する。
- `.vue` は tsc・oxlint・knip の対象外。誤りは `pnpm docs:build`（SSR）と実ブラウザでの確認でしか見つからないので、ロジックは `src/lib` に寄せて薄く保つ。`knip.json` の entry に計算ファイルを足してあるのは、`.vue` からしか import されず未使用扱いになるため。
- `vue` を `package.json` の直接依存に足していないのは、vitepress が自分で解決するため（足さなくてもビルドできることを確認済み）。
- 初期表示は SSR と一致させるため固定の乱数の種を使う。`Math.random` は「別の揺らぎで試す」を押したときだけ。
