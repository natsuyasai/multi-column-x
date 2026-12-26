# アーキテクチャ上の注意点

Tauri / WebView / セキュリティまわりの設計上の制約と背景。z-index・serde のケース変換・desktop / mobile の条件コンパイル・inject のビルド・グリッドレイアウトの要点は CLAUDE.md を参照。

## 外部 WebView への IPC 注入（remote capability）

x.com などの外部 URL を表示するカラム / ポップアップ WebView には、`src-tauri/capabilities/column-webview.json` の `remote` 設定によって IPC（`window.__TAURI__`）が注入される。inject スクリプト（新着数報告・横スクロール中継・メディアポップアップ等）はこの IPC を通じて Tauri コマンドを invoke する。リモートページにアプリのコマンドを開放する設定であるため、対象ドメインは必要最小限に保つこと（次節）。

なお、ログイン完了の検出だけは IPC ではなく、デスクトップでは Rust 側の tokio タスクが URL を 500ms ごとにポーリングして行う（ログイン画面の遷移を JS 注入に依存させないため）。

## remote capability のドメイン限定

`src-tauri/capabilities/column-webview.json` の `remote.urls` はカラム/ポップアップ WebView に IPC（`window.__TAURI__`）を注入する対象を制御する。inject スクリプト（`auto_reload.ts` / `scroll_event.ts` / `image_popup.ts` 等）が x.com 上で `invoke` を使うため IPC 注入自体は必要だが、`https://*` のような全ドメイン許可はリモートページに全カスタムコマンドの呼び出しを許してしまう（サプライチェーン侵害・任意 https サイトへのリンクポップアップ経由での攻撃面拡大）。

- **対象ドメイン**: `https://x.com/*` / `https://*.x.com/*` / `https://twitter.com/*` / `https://*.twitter.com/*` のみ。`http://*` は許可しない。
- **縮退挙動**: 上記以外のドメイン（リンクポップアップで開いた外部サイト等）では IPC が注入されないため、ページ表示自体は正常に行われるが、ツールバーの invoke 系機能（新着バッジ通知・画像ポップアップ等）は無効化される。inject スクリプトは `if (invoke)` 等のガードで未注入時も例外を出さない設計。
- **多層防御**: ドメイン限定に加え、破壊的コマンドをはじめ多くのコマンド（`delete_account_data` / `eval_in_webview` / `close_window` / `save_settings` など。対象は `src-tauri/src/commands/` のコードが正で、`require_main_caller` を使うかどうかで決まる）は呼び出し元ウィンドウが `main` であることを要求する（`commands::require_main_caller`）。x.com 自体がリモートコンテンツであるため、ドメイン限定だけに依存せず両輪で防御する。

## X のページも信頼しない（IPC と起動スクリプトの境界）

X のページ上のスクリプト（XSS、第三者のスクリプト、ページに介入する拡張機能）は、inject と同じ `window.__TAURI__` を直接呼べる。`column-webview.json` に載せるコマンドは「利用者の操作なしに、任意の引数で呼ばれる」前提で作る。

- **誰の操作かを引数で受けない。** アカウントもラベルも表示中の URL も、`caller: tauri::Webview` から Rust が調べる（`report_official_settings` は `AppState.popup_accounts`、`switch_popup_session` は `caller.url()`）。呼べる WebView の種類もラベルの接頭辞で絞る。
- **イベントの購読を許可しない。** `core:event:allow-listen` があると、宛先を絞ったイベント（`emit_to`）も既定の target で全件読め、`tauri://close-requested` を購読すればメインウィンドウを閉じられなくできる。`allow-unlisten` は連番の ID だけで他の WebView の購読を消せる（tauri 2.13.0 で確認）。`emit_to` に替えるだけでは防げない。ページへの通知は、ページが `window` に置いた受け口を Rust が eval で呼ぶ（`commands/webview/mod.rs` の `notify_page`）。契約テストは `acl_contract.rs`。
- **残るリスク**: `switch_popup_session` の `accountId` は利用者がページ内の一覧で選ぶ値なので、ページの申告を使うしかない。X のページのスクリプトは、操作なしに別アカウントへ切り替えて同じ X のページを開ける。検討した対策と推奨は [inject-ipc-shortcuts-notes.md](inject-ipc-shortcuts-notes.md) の「既知の制約: ポップアップのアカウント切替は操作なしでも呼べる」。
- **Android のポップアップは、送信元のアカウントと URL をブリッジ（Kotlin）が確定する。** メッセージの `accountId` / `url` は読まない。詳細は [android-notes.md](android-notes.md)「ポップアップのブリッジが信じてよい値」。
- **X 以外のページには設定を渡さない。** カラムは「カスタム URL」やリンクの移動で外部サイトも表示するため、起動スクリプトは先頭でホストを判定し、X でなければカスタム CSS だけを動かす（`inject/mod.rs` の `only_on_x_pages`）。設定の変更は `window.__multiColumnXConfig` があるページへ NG ワードを eval で書き込むので、X 以外ではこの変数を未定義のまま固定し、ページが用意した変数で受け取れないようにする。判定を Rust（カラムの URL）で行わないのは、X へ転送される URL や、同じカラム内の移動に追従できないため。

## アップデート方式のセキュリティ

更新の配信・適用は改ざんを前提に多層で検証する。

- **デスクトップ**: `tauri-plugin-updater` が `tauri.conf.json` の `pubkey`（minisign 公開鍵）で `latest.json` と成果物の署名を検証してから適用する。エンドポイントは自リポジトリの GitHub Releases（HTTPS）に固定。`latest.json` 内のダウンロード URL は、CI で `github.com` の `releases/latest/download/` 形式にそろえる（`release-theme-reauth-notes.md`「リリース CI / 自動更新」）。
- **Android（APK 自己更新）**: `install_apk_update` コマンドを 3 層で検証する。
  1. **呼び出し元制限**: 純関数 `validate_install_request`（`commands/update.rs`）が呼び出し元ウィンドウを `main` に限定する。x.com を表示するカラム/ポップアップ WebView（remote capability で IPC が注入される）からの invoke を拒否する。
  2. **URL 許可リスト**: ダウンロード URL は自リポジトリの GitHub Releases（`https://github.com/natsuyasai/multi-column-x/releases/download/` プレフィックス）配下の `.apk` のみ許可。`..` / `\` / `?` / `#` / `@` / 空白などパストラバーサル・リダイレクト誘導・userinfo トリックに使われる文字を拒否する。
  3. **SHA-256 検証（fail-closed）**: 期待ハッシュは GitHub Releases API（`/releases/latest`）の APK アセットの `digest` フィールド（`sha256:<hex>`）から取得する（`src/lib/githubRelease.ts` の `parseDigestSha256`）。API は CORS ヘッダ（`Access-Control-Allow-Origin: *`）を返すため WebView から読める。TS 側（`src/services/updater.ts` / `src/lib/githubRelease.ts`）がこの期待ハッシュを `install_apk_update` に渡し、Kotlin の `ApkHashVerifier` がダウンロード後に照合してから OS インストーラを起動する。`digest` が取得できない・不正な場合はインストールを中止する。
     - **なぜ API digest か**: リリースの `.apk` ダウンロード URL（`release-assets.githubusercontent.com`）は CORS ヘッダを返さないため、WebView の `fetch()` で直接ハッシュ（サイドカー等）を取得すると reject されて更新が中断する。CORS の効く API レスポンスに含まれる `digest` を使うことでこれを回避する。`release.yml` が併載する `.apk.sha256` はアプリでは使わず、`sha256sum -c` 等の手動検証用アーティファクトとして残している。
- **CI/配信**: `release.yml` / `ci.yml` の GitHub Actions はすべてコミット SHA にピン留めし（タグ差し替え攻撃対策。特に署名鍵が渡る `tauri-action`）、署名鍵・keystore を扱う `desktop` / `android` ジョブは `environment: release` 下に置く（承認ゲート・Secrets 保護）。

`MainActivity.downloadAndInstallApk`（戻り値は結果コードの String）のシグネチャを変更した場合は、`proguard-rules.pro` の keep ルールも同時に更新すること（R8 難読化でのリリースビルド限定 `NoSuchMethodException` を防ぐ）。
