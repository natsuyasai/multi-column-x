# リリース・テーマ切替・再認証 開発ノート

スコープ外とした判断、リリース／自動更新の CI 構成、テーマ切替、更新進捗表示、更新後ダイアログ（WhatsNew）、再認証（Cookie 上書き）に関する実装時の設計判断・落とし穴を記録する。`architecture-overview.md` の「アップデート方式のセキュリティ」節は前提とし、ここでは重複しない補足知見のみを扱う。Android 固有の Cookie 関連知見は `android-notes.md` を参照。

## 意図的にスコープ外とした判断

- ヘッダーカスタマイズ用スクリプト（数百 KB の React バンドル）の軽量化は、inject アーキテクチャの再設計が必要になるため見送っている。
- IPC 定数の TS/Rust コード生成一本化も、契約テスト（fixture 比較）方式で十分と判断し見送っている。
- 設定の既定値の同期（Rust / TS / 契約テスト）は CLAUDE.md のとおり。`defaultScrollPosRestoreEnabled` は欠落時も新規インストール時と同じ `false`。

- **リリースビルドでも tauri の `devtools` を有効にしている**（`src-tauri/Cargo.toml`）。Linux の WebKit インスペクタ（`WEBKIT_INSPECTOR_HTTP_SERVER`）は、リリースビルドではこの feature が無いと開かず、リリース前試験で配布物そのものを調べられなくなるため。試験用の feature に分けると、試験したビルドと配布するビルドが別物になる。利用者が自分の端末で開発者ツールを開けるだけで、ページ側から使える機能は増えない。
- **`chrono` の unmaintained の勧告（RUSTSEC-2026-0543）は許容している**: `m3u8-rs` 経由の依存で、最新の 6.0.1（2026-12-26 時点）でも必須。脆弱性ではなく保守終了の通知で、`cargo audit` は警告として扱う。使うのは HLS プレイリストの日時タグ（RFC 3339）の解析だけ。`m3u8-rs` が `chrono` を外した版を出したら更新する。

## リリース CI / 自動更新

- Windows/Linux の desktop ビルドジョブが同一 Release に更新用 JSON を書き込むため、両プラットフォーム分の情報が正しくマージされるかは構成変更のたびに要確認（ジョブの実行順序や生成方式次第で片方しか反映されない懸念がある）。片方が丸ごと欠けた場合は、後続の `rewrite-updater-json` ジョブが必須キーの欠落として失敗する。
- **`latest.json` の URL 書き換え**: tauri-action v1 が作る `latest.json` の `url` は `api.github.com/repos/…/releases/assets/<id>` になり（無効化する input は無い）、利用者の更新ダウンロードが未認証 API の上限（60 回/時/IP）を消費する。この枠はアプリの新着情報取得や Android の更新確認とも共有する。そのため `release.yml` の `rewrite-updater-json` ジョブ（デスクトップの全ビルド後に 1 回）で `scripts/updaterJson.mjs` を実行し、`https://github.com/…/releases/latest/download/<ファイル名>` へ書き換える。同じジョブで、デスクトップの更新ダイアログに出る `notes` にリリース本文を入れる（tauri-action に `releaseId` だけを渡すと空になる）。
  - **書き換え方式を選んだ理由**: `latest.json` を自前で生成すると、プラットフォームキーと署名の対応付けを保守し続けることになる（例: `linux-x86_64-deb` が欠けると deb 版は AppImage 用の `linux-x86_64` を参照する）。URL だけを書き換えれば、キーと署名は action が作ったものがそのまま通る。
  - **失敗側に倒す**: 知らない形の URL、アセット一覧に無い ID、必須キー（`REQUIRED_PLATFORMS`。`tauri.conf.json` の `bundle.targets` に対応）の欠落はジョブを失敗させる。tauri-action や `bundle.targets` を変えて失敗した場合は、生成内容を確認してから書き換え側を直す。
  - **全ジョブが成功するまで下書きを公開しない**（最後に動く `publish-release` の成功が目印）: このジョブは `android` を待たないため、これだけの成功で公開すると APK が無いことがあり、Android では新しい版があるのに「最新のバージョンです」と表示される。リリースは常に draft で作られ、人が手で公開するまで利用者には届かない。ただしジョブが赤くても公開の操作は止められないので、公開前に必ず結果を確認する。このジョブが失敗した時点で、下書きの状態は次のどちらかになる。
    - 書き換えで失敗（削除の前）: `latest.json` は `api.github.com` の URL のまま。公開しても更新はできるが、レート制限の対象になる。
    - 削除に成功してアップロードに失敗: `latest.json` が無い。公開すると `releases/latest/download/latest.json` が 404 になり、**全利用者の更新確認が失敗する**。
  - **本文を手直ししたら再実行する**: `notes` はジョブが動いた時点の本文なので、下書きの本文を直したら公開前にこのジョブだけを再実行する。`create-release` から再実行すると、本文が自動生成の内容に戻る。
  - **再実行**: 書き換え済みの URL はそのまま通る。削除と再アップロードの間で失敗して `latest.json` が無くなった場合は、`desktop` ジョブを Windows と Linux の両方とも再実行する（片方だけだと、もう片方の項目が無い `latest.json` になり必須キーの欠落で失敗する）。
  - **アップロード時の content-type は `application/octet-stream`**: tauri-action は既存の `latest.json` を読み込んでマージするため、`application/json` で上げると `desktop` ジョブの再実行で読み込みに失敗する。
  - **URL はタグ固定にしない**: `releases/latest/download/` は、下書き公開時にタグ名を変えても壊れない。その代わり、更新の確認からダウンロードまでの間に次のリリースを公開すると 404 になる。
- `scripts/fixtures/latest-v0.9.3.json` は公開済みの実物で、書き換え結果の正解データとして使う。tauri-action v1 の入力側の形式はソースから読み取ったもので、実リリースでの確認は別途必要（`tauri-action-v1/integration-test.md`）。
- **Release ワークフローを試せるブランチ**: `release` 環境はデプロイを `main` / `develop` ブランチと `v*` タグに限っている。それ以外のブランチで手動実行すると、`create-release` はタグと下書きを作るが、`desktop` と `android` は開始前に拒否される。ワークフローの変更を実際に確かめるには `develop` に入れてから実行する。
- **Linux のアプリ内更新は AppImage だけ**。Tauri の updater 自体は deb にも対応していて、`latest.json` の `linux-x86_64-deb` を選び `pkexec dpkg -i` まで実行する。`dpkg -i` は増えた依存パッケージを入れないため使わず、deb 版ではリリースページを開く（`src/services/updater.ts` が `getBundleType()` で判定する）。`linux-x86_64-deb` のキーは消さない。消すと deb 版が AppImage 用の `linux-x86_64` を参照する。
- リリース CI のデスクトップビルドは Windows と Linux のみ（macOS は対象外）。Windows のコード署名は行わない方針（SmartScreen 等の警告は許容している）。

## CI のキャッシュ

- **`ci.yml` は `develop` / `main` への push でも動かす**: GitHub Actions のキャッシュは、その PR 自身・マージ先・デフォルトブランチで作られたものしか復元できない。PR の実行だけでは他の PR と共有できず、同じ内容が PR ごとに保存されて容量（既定 10GB）を圧迫する。リリース PR（develop → main）からは `develop` のキャッシュが見えないため、`main` でも作る。
- push の実行はキャッシュを作るのが目的なので、キャッシュに関係しない `frontend-static` / `frontend-unit` は省く。
- **依存を更新した PR**: Rust は直前のキャッシュを土台に、更新したクレートとそれに依存するクレートだけを作り直す。pnpm / Gradle / Playwright はキーの完全一致でだけ復元するため、変わったものは取得し直す。
- **`ci.yml` の `android` ジョブに rust-cache を付けない**: キーには既定でジョブ ID が入るため、`release.yml` の `android` と同じキーになる。CI 側（`cargo metadata` だけで `target` が無い）が先に保存すると、Release の Android ビルドがキャッシュなしと同じ遅さになる。同じジョブ ID で rust-cache を使うときは `shared-key` などでキーを分ける。

## テーマ切替

- 色をトークン化する際は用途ベースで判断すること。同じ16進数値でも背景・境界・テキストなど用途が異なれば別トークンに割り当てる必要があり、機械的な文字列置換で済ませてはいけない。
- ベースラインの `:root` にダーク値をデフォルト設定することで、テーマ解決前の初期描画フラッシュを防止している（既定がダークであることに依存した設計）。
- `matchMedia` 非対応環境は `light` 指向にフォールバックし、不正な `theme` 値は `dark` にフォールバックする、という境界値仕様になっている。
- モバイル UI の白半透明色は、トークン化すると半透明の質感が失われるが「本体テーマとの統一を優先する」という明示的なトレードオフ判断をしている。
- Android の `themes.xml` はテーマ切替の対象外。
- カラム内 WebView（X 本体ページ）にも、アプリ設定パネルでテーマを変更して適用した瞬間に（`src/hooks/useSettingsApplyHandlers.ts` 経由）解決済みテーマ（dark/light、system は OS 配色の解決値）を全カラムの X 公式ページの `night_mode` Cookie（`WEBVIEW_SCRIPTS.applyNightModeCookie`）へ反映してリロードする。値が変化した場合のみリロードする。
- 配色は WCAG コントラスト基準（文字・アイコン 4.5:1、`border-strong` の輪郭 3:1）で設計しており、`src/lib/themeContrast.contract.test.ts` が全トークン×背景の組み合わせを検証する。`text-disabled` と装飾の区切り線（`border` / `border-subtle`）は対象外。
- accent は文字・アイコン・枠用（`--mcx-accent`、ダークは明るい青 / ライトは濃い青）と、白文字を載せる塗り用（`--mcx-accent-fill`。`--mcx-accent-hover` はその hover 色）に分離している。
- 活性状態の文字・アイコンを `opacity` で薄めると実効コントラストが下がるため、階調は `text-secondary` / `text-tertiary` / `text-muted` のトークンで表現する（無効状態・アニメーション・ドラッグ演出は除く）。

## 更新ダイアログの抑制（後で / しばらく表示しない / スキップ）

判定は `src/lib/updatePrompt.ts`、記録は `useAppUpdater` が `localStorage` に持つ。抑制するのは起動時の自動チェックだけで、手動の「更新を確認」は記録を無視する。

- **「後で」は何も記録しない**（次回起動時に再表示）。手動の確認から開いて「後で」を押しても、以前のスキップや期間は消さない。内容を見て閉じただけで以前の選択が取り消されるのを避けるため。
- **スキップの記録のキーは `mcx_dismissedUpdateVersion` のまま**。以前の「後で」は実質スキップだったので、旧版の記録をそのまま引き継ぐ。名前を変えると、見送ったバージョンが更新後に再び表示される。
- **「しばらく表示しない」はバージョンに関係なく効く**（ユーザー判断）。期間中にさらに新しい版が出ても表示しない。
- **記録するのは終了時刻**。現在から 72 時間より先の値は、端末の時計が戻されたとみなして無視する。無視しないと、ずれた分だけ長く案内が止まる。期間（`UPDATE_SNOOZE_DAYS`）を短くするときは、旧版で記録した長い期間も無効になる。
- `settings.json` には入れない。端末ごとの一時的な状態で、バックアップで別の端末へ持ち込む意味が無いため。

## 更新進捗表示

- Android（mobile）側は Kotlin から JS へのバイト単位進捗通知チャネルが無く、大改修になるため対象外と判断している。ダウンロード開始を1回通知するだけの簡易対応に留まっている。
- **Windows でインストーラを起動できなかったときは、アプリを起動し直す。** updater プラグインは起動（`ShellExecuteW`）の直前に `cleanup_before_exit` を呼び、全ウィンドウを隠して設定ストアも閉じるが、起動に失敗しても戻さない。画面が無く、設定も保存できないまま残るため、`updater.ts` がメインウィンドウの非表示を目印に `relaunch_app` を呼び、次の起動で失敗を知らせる。署名の検証などその前の失敗ではウィンドウが残るので、ダイアログに失敗を出すだけにする。
- リリースを作らずに更新を試験する手順・設計（UI モック / ローカル配信）は [updater-test-notes.md](updater-test-notes.md) を参照。

## 更新後ダイアログ（WhatsNew）の複数バージョン表示

更新後の初回起動で、前回起動バージョンより新しく今回バージョン以下のリリースノートを、新しい順に最大 3 件表示する（`src/lib/githubRelease.ts` の `fetchWhatsNewSelection` / `selectWhatsNewEntries`、`src/hooks/useWhatsNew.ts`、`src/components/WhatsNewDialog/`）。

- **一覧 API を 1 回だけ呼ぶ**: `GET {releasesApiBase()}?per_page=30` を 1 回呼び、範囲の絞り込み・降順ソート・先頭 3 件の切り出しはクライアントで行う。バージョンごとに `releases/tags/v…` を叩く方式は、飛ばしたバージョン数だけリクエストが増え、未認証の rate limit（60 回/時）を圧迫するため採らない。`per_page=30` は 3 件上限に対して、draft / prerelease / 本文空で除外される分を見込んだ余裕を持たせた値（API の既定値と同じ）。複数ページを辿る処理は持たない。
- **3 件上限と、省略の注記に件数を入れない理由**: 縦に長くなりすぎるのを避けるため上限は 3 件（`WHATS_NEW_MAX_ENTRIES`）。適格件数が 3 を超える（`hasMore`）ときは「それ以前の更新はリリースページで確認できる」旨を件数なしで注記する。一覧は 1 ページ分しか取得しないため、範囲全体の正確な件数は分からない（30 件を超えて遡る場合は注記の件数が嘘になる）。
- **除外条件**: `draft` / `prerelease` は一般ユーザーへ公開された更新ではないため除外する。本文が空または空白のみのリリースは表示しても意味が無いので飛ばし、**上限の 3 件にも数えない**（空のリリースが続いても表示枠を食わない）。
- **リリースページへのリンクを開く手段**: 既存の opener プラグイン（`@tauri-apps/plugin-opener` の `openUrl`）を使い、新規 Rust コマンドは作らない。コマンドを増やすと `build.rs` の `AppManifest`・capability・`generate_handler!` の同期が必要になる割に、やることが「URL を既定ブラウザで開く」だけのため。呼び出しは `src/services/releasePage.ts` の `openReleasePage()` に集約し、固定 URL（`RELEASES_PAGE_URL`）・引数なしにしている。ガイドのページも同じ流儀で `src/services/userGuidePage.ts` の `openAutoReloadTimingGuide(language)` が開く（URL は表示言語から決まる固定の 2 件だけで、任意の URL を受け取らない）。
- **リリースページ以外を開けないことの担保**: `src-tauri/capabilities/default.json`（`main` 専用・ローカル）に `opener:allow-open-url`（許可 URL はリリース一覧 `https://github.com/natsuyasai/multi-column-x/releases` と、利用ガイドの「自動更新のタイミング」ページの日本語版・英語版 `https://natsuyasai.github.io/multi-column-x/auto-reload-timing` / `.../en/auto-reload-timing` の計 3 件。いずれも完全一致で、`*` などのワイルドカードは使わない）だけを付けている。`column-webview.json` は `remote`（x.com 系）指定の capability で、ローカルのメイン UI には効かないため、メインの opener 権限とは無関係であり、opener / shell 権限も持たない（リモートの x.com ページに渡さないため。契約テストが検査する）。この capability の `windows` に `main` が入っているのは、デスクトップのカラムが main ウィンドウの子 WebView（`currentWindow.label` が "main"）で、ウィンドウのラベルで判定されるため（外すと全カラムの inject IPC が ACL で拒否される。実機で確認済み）。加えて `openReleasePage` が URL を受け取らない（コード側）ことでも固定している。`acl_contract.rs` の契約テストが `default.json` の opener 許可（上記 3 件のみ）と `column-webview.json` の権限・対象ウィンドウを検査する。
- **見出し階層**: ダイアログ `h2`（タイトル）→ 版ごとの `h3` → リリース本文内の `##` / `###` は `h4` に落とす。複数版を並べると本文内見出しが版見出しと同じ階層に並び、どこからどこまでが 1 つの版か分からなくなるため。版ごとに `<section>` で包む。
- **リンクの配置と実装**: リンクは `.notes`（スクロール領域）の外、閉じるボタンの上に置く。本文が長くスクロールしても、省略注記とリンクには常に到達できる。要素は `<a href={RELEASES_PAGE_URL}>` ＋ `onClick` で `preventDefault()` してから `onOpenReleasePage()` を呼ぶ。`href` を持たせるのは、リンクとしてのアクセシブルネーム・フォーカス・URL の確認（コピー）を保つため。`preventDefault` は、WebView 内でリリースページへ遷移してアプリの画面が置き換わるのを防ぐため。
- 試験用サーバー（`scripts/updater-test`）が一覧エンドポイントを配信する点は [updater-test-notes.md](updater-test-notes.md) を参照。

## 再認証（既存アカウントの Cookie 上書き）

- **背景**: 既存アカウントの `dataDirectory` を再利用してログイン画面を開くと、既存 Cookie が残って実質「新規ログイン」にならない。そのため以下の設計にしている。
- **設計の核心**: 空の一時プロファイル／一時 `dataDirectory` で完全に新規のログインを行い、Cookie による同一性照合を行った上で、一致または初回（未登録）の場合のみ対象アカウントへ上書きコミットする。不一致・失敗・キャンセル時は元セッションを一切変更せず温存する。
- desktop はストア上の `dataDirectory` を差し替えて WebView 群を再生成するだけで新セッションに切り替わる（カラムは常にアカウントの `dataDirectory` を参照する設計のため）。旧ディレクトリの削除は、Windows の WebView2 がウィンドウ生存中プロファイルフォルダをロックするため、全カラムを作り直した後に実行する（失敗しても致命的ではなく、削除予定に残して次の起動で消す）。
- JNI シグネチャ変更を避ける工夫として、一時プロファイル ID は Kotlin 内部で生成し、既存の呼び出しインタフェースのシグネチャ自体は変更していない。これにより ProGuard keep ルールの追加同期を回避している。
- 再認証まわりを触る際は、次の3点の方針を前提として踏まえること。
  - mobile 側の一時プロファイルの後始末: 読み込み済みのプロファイルは同じプロセスの中では消せない。`AddAccount.kt` の `finishReauthWithSentinel` は `WebViewProfiles.clearSession` でログイン状態だけを消し、プロファイル自体は次の起動時に `deleteLeftovers` が `reauth-tmp-` をまとめて消す。
  - Cookie クリアの非同期完了待ち: `commitReauthCookies`（`AddAccount.kt`）は `cm.removeAllCookies { ... }` のコールバック内で新しい Cookie の `setCookie` / `flush` を行っており、クリア完了を待ってから注入する実装になっている。
  - desktop 側の使わない保存先（キャンセル・取得失敗・不一致時の新しい保存先、成功時の古い保存先）: 途中でアプリが終了しても残らないよう、削除を始める前に削除予定（`pendingDataDirectoryDeletions`）へ載せ、消せたら外す（`accountWindowFlows.ts` の `deleteUnusedDataDirectory`）。`delete_account_data` は最大5回・200ms間隔で再試行する。消せなければ予定に残り、次の起動で自動で再実行される。Linux では、消せても作り直されうるので必ず残す。Windows では設定画面の「データフォルダの削除を再実行」からも試せる（Linux の設定画面には、この起動で手放した分は出ない）。詳細は [external-column-data-cleanup-notes.md](external-column-data-cleanup-notes.md)。
