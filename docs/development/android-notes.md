# Android 開発ノート

Android 対応（アカウント追加、モバイルタブバー、APK 自己更新、Cookie 共有、メディアの拡大表示など）に関する実装時の設計判断・落とし穴を記録する。

## Kotlin の配置と `MainActivity` に置くもの

- Kotlin は機能単位のサブパッケージに置く。新規ファイルは該当機能のパッケージへ。
- `MainActivity` / `AppBridge` はルートパッケージ固定。マニフェスト（`.MainActivity`）・ProGuard の keep・adb の起動手順・Rust の JNI 関数名（`Java_com_natsuyasai_multicolumnx_AppBridge_*`）に結び付いているため動かさない。`generated/` も package はルートのまま。
- マニフェストのクラス参照と ProGuard の keep ルールのクラス名はパッケージ付きで書く。keep 対象が実在しなくても R8 はエラーにせず難読化してしまうため、`ProguardRulesContractTest` が `proguard-rules.pro` の keep 対象クラスの実在を検査する。
- `MainActivity` は **ライフサイクル・端末の戻る操作・メイン画面の描画プロセス復旧・Rust から呼ばれる窓口** に絞り、機能ごとの処理は別クラスに切り出して `MainActivity` のプロパティ初期化子で生成・委譲する。
- **Rust から名前指定で呼ばれるメソッドは、`MainActivity` に同じシグネチャで残し、本体を各クラスへ委譲する**（ProGuard の keep が `MainActivity` のメンバーを名前で指定しているため。「Android ProGuard keep ルールの同期」参照）。メソッドの本体を移すときも、`MainActivity` 側の名前・引数・戻り値・`public` は変えない。
- 新クラスは Activity 丸ごとではなく、必要な依存（`Context` / `() -> FrameLayout` / `UiThread` / 他クラス / コールバック）をコンストラクタで受け取る。`contentRoot` や `contentResolver` は Activity の初期化前（プロパティ初期化子の時点）には使えないため、ラムダか呼び出し時に参照する。
- `registerForActivityResult` は Activity の生成完了前に呼ぶ必要があるため、ランチャーを持つクラス（`VideoDownloadController` / `FileChooserLauncher` / `BackupLaunchers`）は `MainActivity` のプロパティ初期化子で生成する（登録順はこの順で固定）。
- View の重なり順（`restoreOverlayOrder`）と描画プロセス異常終了の振り分け（`handleRendererGone`）は複数クラスにまたがるため `MainActivity` に残し、各クラスへはコールバックで渡す。
- 契約テスト（`ActivityTeardownContractTest` など）はソース文字列を読むため、処理を移したら読むファイルの一覧（`creatorFiles` など）も追従させる。

## Android の単体テスト実行

app モジュールの variant は universal フレーバー付きのため、`testDebugUnitTest` では **app のテストは実行されない**（`:app:testUniversalDebugUnitTest` を使う）。gitignore 対象の Android 生成ファイル（`tauri.settings.gradle` / `tauri.build.gradle.kts` / `tauri.properties`）は新しい git worktree には存在せず、`pnpm format` の Kotlin 部や単体テストが失敗するので、元のリポジトリからコピーする（手順: `.claude/skills/android-dev-setup`）。

## プロジェクトと CARGO_HOME は同じドライブに置く

- 症状: Windows でプロジェクトと `CARGO_HOME`（既定は `$env:USERPROFILE\.cargo`）のドライブが違うと、Android ビルドの Kotlin コンパイルで `this and base files have different roots` が出る（`Daemon compilation failed` / `Could not close incremental caches` を伴う）。Kotlin 2.3.10 はフォールバックでビルドが成功するが、2.3.20 以降（現在の版を含む）はビルドが失敗する。
- 原因: Tauri とプラグインの Android モジュールは cargo registry 内のソースを直接コンパイルする（参照先は生成物の `tauri.settings.gradle`）。Kotlin の増分コンパイルはソースとプロジェクトの相対パスを使うため、ドライブが違うと計算できない。
- 対処: `CARGO_HOME` をプロジェクトと同じドライブへ移す。`RUSTUP_HOME`（ツールチェーン）は移さなくてよい（手順: `.claude/skills/android-dev-setup`）。
- 注意: `tauri.settings.gradle` は git worktree ごとに生成されるため、移行後は他の worktree も再ビルドする（またはコピーし直す）まで旧パスを参照する。

## Kotlin の版

Kotlin（`build.gradle.kts` の `kotlin-gradle-plugin`）は 2.4.21（2.3.21 は CVE-2026-53914 の影響を受けるため上げた）。AGP 8.13.2 のまま 2.5.0 にしない理由は次のとおり。

- 同梱の lint が 2.5.0 のメタデータを読めず、release ビルドの lintVital で `Module was compiled with an incompatible version of Kotlin` が出る（ビルドは止まらない）。
- 同梱の R8 8.13.19 は、[Android の対応表](https://developer.android.com/build/kotlin-support)（2026-12 確認）で 2.5.0 への対応を確認できない。
- 2.5.0 では `org.jetbrains.kotlin.android` の非推奨警告が出る。lint のエラーを `android.experimental.lint.version` で解消すると experimental の警告も増える。

Kotlin の版を上げるときは、release ビルドのログに上記の lint エラーが無いことと、対応表を確認する。

### ビルドツールが引く脆弱な依存は上書きしない

AGP 8.13.2 が引く netty / guava / bouncycastle / commons-compress / jose4j / jdom2 と、ktlint 1.5.0 が引く logback には既知の脆弱性がある。修正版へ上書きするコミットを一度入れて取り消した（[PR 395](https://github.com/natsuyasai/multi-column-x/pull/395)）。ビルドや動作の不具合が理由ではなく、次の判断による。

- 推移的な依存は上書きせず、各ツール（AGP・ktlint・Tauri）が指定する版に合わせる。
- どちらもビルドと lint のときだけ使われ、APK には入らない。
- ツールを上げても解消しきれない（2026-12 の確認で、AGP 9.5.3 にも guava・bouncycastle・jose4j・jdom2 の、ktlint 1.8.0 にも logback の影響する版が残る）。

脆弱性の検査で再び挙がったら、上書きではなくツール側の更新で解消するかを確かめる。直接指定している依存（Gradle 本体・Kotlin Gradle Plugin など）は修正版へ上げる。

## Android ProGuard keep ルールの同期

`android_bridge.rs` が `env.call_method()` で文字列指定して呼び出す `MainActivity` のメソッドは、リリースビルドで R8 に難読化されると `NoSuchMethodException` が発生して WebView が作成されない。

**`MainActivity.kt` のメソッドシグネチャを変更したら、必ず `src-tauri/gen/android/app/proguard-rules.pro` も同時に更新すること。**

対象操作と対応ルール:

- メソッドを追加 → `-keepclassmembers` に同じシグネチャのエントリを追加
- 引数を追加・削除 → keep ルールの型リストを新シグネチャに合わせて更新
- メソッドを削除 → keep ルールからそのエントリを削除

デバッグビルドでは R8 が無効なため症状が出ず、リリースビルドで初めてクラッシュする。変更後はリリースビルドで動作確認すること。

`JniBridgeContractTest` が、`android_bridge.rs` の呼び出し名・シグネチャと `MainActivity`・keep ルール、および `Java_…_AppBridge_*` と `AppBridge` の `external fun` の一致を検査する。ソースを正規表現で読むため、`call_method` には名前とシグネチャを文字列で直接書く（読み取れない呼び出しが増えるとテストが失敗する）。

## Rust から UI スレッドの処理を待つとき

- `runOnUiThreadSync` は 5 秒で `TimeoutException` になり、Rust では `Err` になる。まだ始まっていない処理は取り消す（「失敗」を返した後で画面だけが出ると、Rust の記録と食い違うため）。WebView の破棄・退避（`removeColumnWebView` / `removePopupWebView` / `hidePopupWebView`）だけは `cancelOnTimeout = false` にする。取り消すと画面に残り続けるため、時間切れでは待つのをやめるだけにし、後から必ず行われるので失敗にもしない（失敗にすると、投稿画面のアカウント切替が途中で止まり、Rust の常駐の記録が古いまま残る）。
- 起動時のカラムの作成が失敗したら、フロント（`mobileColumnActivation.ts`）が 1 秒後に 1 回だけ作り直す。起動時の作成はほかに機会が無く、空白のまま残るため。表示するたびに作り直すことはしない（描画プロセスが落ち続けるカラムの、作り直しの上限をすり抜ける）。
- Rust は `MAIN_ACTIVITY` のロックを参照の複製の間だけ持つ（`with_activity`）。持ったまま Kotlin を待つと、APK のダウンロードのような長い処理の間、他の JNI 呼び出しと画面の作り直し（UI スレッドの `initContext`）が止まる。

## 端末の戻る操作（メイン画面への問い合わせ）

処理順・画面側の登録方法・メイン WebView を `onWebViewCreate` で受け取る理由（`WryActivity.kt` は生成物で編集しない）・ProGuard 変更が不要な理由は `settings-panel-navigation-notes.md`「Android の戻る操作」を参照。

## アカウント追加（別 Activity 方式）

- `window.add_child()` は Tauri 2 の Android 実装では使用不可。当初アカウント追加もポップアップと同様 `add_child()` で実装予定だったが不可能と判明し、別 Activity 方式（`WebviewWindowBuilder` を使用し、ラベルのケバブケースがパスカルケースの Activity クラス名に対応、`AndroidManifest.xml` に登録）に変更した。
- `WebviewWindowBuilder::build()` を呼んだ直後、Android の IPC ルーティング先が新規 Activity の WebView に切り替わる。そのままコマンドが `Ok(...)` を返すと、コールバックが新規 Activity 側に届いてしまい、呼び出し元（メイン WebView）の `invoke()` Promise が永久に unresolved になる。対策として `build()` を `tokio::spawn` 内に隔離し、`Ok(...)` を `build()` より先に返している。
- x.com は SPA であり、ログイン後の `/home` 遷移は `pushState` によるもの。Android WebView の `onPageStarted` は `pushState` では発火しないため、Rust 側の `WebviewWindow::url()` ポーリングでは遷移を検知できない（デスクトップ版は Chromium の挙動でこのポーリングが機能するため非対称）。対策として `location.pathname` を見る init script 経由の JS ポーリングに切り替えている。
- Rust から `window.close()` しても Android の別 Activity（アカウント追加用）は閉じない（multi-window の close dispatch が機能しない）。Kotlin 側（`AddAccount.kt`）が自分で sentinel ファイル（`app_data_dir()` 配下の `add_account_login_complete` / `add_account_login_cancelled`）を書いて `finish()` し、Rust の `open_add_account_window` がそのファイルを 500ms 間隔でポーリングして完了を検知する方式で回避している。
- **センチネルを書かずに終わる経路を作らない**（Rust が最大 10 分待ち、その間やり直せない）。`MainActivity` は `singleTask` なので、ログイン画面の表示中にホームへ出てランチャーから戻ると、上にある `AddAccount` は結果を書く機会なく終了させられる。`onDestroy` で「`isFinishing` かつ未完了」なら取り消しのセンチネルを書く（`abandonedLoginSentinel`）。`isFinishing` が false の破棄では画面が作り直されてログインを続けるため書かない。Rust 側も、画面を起動できなかったら待たずに `launch-failed` を返す。時間切れでは、Rust が待つのをやめる少し前に画面が自分で閉じる（`isLoginExpired`）。
  - 既知の制約: 背面にいる間に OS が画面を先に破棄し（`isFinishing` が false）、その後にランチャーから戻ると、`onDestroy` が再び呼ばれず取り消しを書けない（開発者オプション「アクティビティを保持しない」やメモリ不足のとき）。Rust の時間切れで解ける。
- 前面 Activity（アカウント追加用）がある間、MainActivity の WebView は Android に suspend されるため、Rust から `emit()` してもメイン側 JS は実行されずイベントを受信できない。そのため `document.visibilitychange`（可視化時に1回確認）を主系、遅延 emit を副系とする二重経路を設けている。
- リスクとして残っている点: `WebviewBuilder::data_directory()` によるアカウント間セッション分離は、Android ではデスクトップほど確実ではない可能性がある。複数アカウントを実機で分離検証する際は注意すること。

## モバイルタブバー（inject 方式からの方針転換）

- 当初は X の DOM に注入するスクリプトでタブバーを実装していたが、column WebView（x.com を表示する外部 WebView）には Tauri の IPC ブリッジが注入されないため、タブバー自体は見えるのに操作が一切効かないという不具合があった。**inject スクリプトはメイン React アプリの UI 代替を担えない**（IPC 制約）という教訓から、この方式は全面撤去している。
- 代わりに React 側の `MobileTabBar` を column WebView の下にタブバー高さ（`MOBILE_TAB_BAR_HEIGHT_REM` = 3.5rem、標準倍率で 56px）の隙間を空けて常時表示する方式に置き換えた。撤去に伴い、旧方式専用だった Rust コマンドや `eval_in_webview` 経由のタブバー更新呼び出しも不要になり削除している。
- column WebView と React タブバーの境界（`y = innerHeight - タブバー高さ` 付近）に視覚的な段差が生じうる、というリスクが設計時点で指摘されている。x.com コンテンツ下端が切れて見える場合は `padding-bottom` の CSS 注入や、column 高さをタブバーと重ねる対処が候補として挙がっていたが、実装完了時点で解消済みという確証はない。実機で段差が見えたらこの経緯を思い出すこと。

## APK 自己更新

- Android は Tauri 標準の自動アップデータを使わず、GitHub Releases API を直接叩いて自前で APK をダウンロード・インストーラ起動する独自経路（JNI 経由で MainActivity 側のダウンロード・インストール処理を呼ぶ）。desktop の更新機構とは UI 層のみ共有し、実処理は完全に別。
- Android 8.0 以降は `packageManager.canRequestPackageInstalls()` が false の場合、ダウンロードせず「不明アプリのインストール許可」設定画面へ誘導する分岐がある。初回インストール時に必ず踏む導線。
- **結果の返し方（JS へ必ず通知する）**: `MainActivity.downloadAndInstallApk`（`ApkInstaller`）は **ダウンロード・ハッシュ検証・インストーラ起動までを呼び出しスレッドで同期的に行い、結果コード（String）を返す**（`ApkInstaller.RESULT_*`: `started` / `install_permission_required` / `download_failed` / `hash_mismatch` / `installer_launch_failed`）。Rust の `install_apk_update` は JNI 呼び出しを `spawn_blocking` で実行し（数分かかり得るため非同期ワーカーを塞がない）、`install_result_to_result` が `started` 以外のコードをそのままエラー文字列にして JS へ返す。JS は `updater.ts` が `InstallError`（`src/lib/installError.ts`）にし、`useAppUpdater` が原因別の案内文言（`messages:update.install*`）を `installError` に設定して `installing` を解除する。更新ダイアログは「更新中…」のままにならず、「更新する」「後で」を再び押せる。以前はダウンロードを Kotlin の別スレッドで行い JNI は即 true を返していたため、ダウンロード失敗・ハッシュ不一致・インストーラ起動失敗はログに出るだけで JS に伝わらず、ダイアログが固まっていた（実機試験 A-31 で確認）。結果コードを増減するときは Kotlin / Rust（`install_result_to_result` のテスト）/ `installError.ts` / 文言（ja・en）を同時に更新すること。
- **背面でダウンロードが終わったとき**: Android 10 以降、背面からの `startActivity` は例外なしに抑止される。前面でなければ検証済みの APK を保持して `started` を返し、`onResume`（`ApkInstaller.onForeground`）でインストーラを起動する。前面の画面はプロセスで持つ。ダウンロードは始めた画面の `ApkInstaller` で続くため、途中で画面が作り直されると、その画面の前面・背面では判定できない。
- 副作用: invoke はダウンロード完了まで解決しないため、その間 JS は `downloading` の進捗（不確定）のまま待つ。`awaitingInstall` はインストーラ起動後だけ通知する。
- 同一署名であることが上書き更新（アンインストール不要）の前提条件。署名が変わると自己更新は失敗し、ユーザーは手動再インストールが必要になる。
- APK の整合性は GitHub アセットの `digest`（`sha256:<hex>`）を `install_apk_update` の `expected_sha256` として渡し、Kotlin 側 `ApkHashVerifier` で検証してからインストーラを起動する。URL は自リポジトリの Releases ダウンロード URL に限定され、呼び出し元は main ウィンドウのみ（`commands/update.rs` の `validate_install_request`）。
- GitHub Release の資産名判定（`src/lib/githubRelease.ts`）は `.apk` 拡張子で最初にマッチしたものを使う実装。将来 Release に複数の `.apk`（アーキテクチャ別など）を置くと、意図しない資産を掴むリスクが仕様上ある。
- バージョン比較は `.`/`-`/`+` 区切りの数値パースによる簡易版で、プレリリースタグの大小関係などは考慮していない。

## Cookie 共有まわり

- `api.x.com` はカラム WebView のホストと別ドメインのため、`CookieManager.setAcceptThirdPartyCookies(wv, true)` を設定しないと v1.1 API が 401 になる。
- Profile API 非対応端末では「WebView 生成時 → loadUrl 前に Cookie 設定」という順序が必須。共通化ヘルパーを触る際もこの順序を壊さないこと。
- 再認証（既存アカウントの Cookie を新規ログイン結果で上書きする機能）まわりでは、プロファイル対応端末においてアカウント追加用 WebView とカラム用 WebView が同一の `account-{accountId}` プロファイルを共有しており、`x_cookies.txt` は非対応端末向けのフォールバックスナップショットに過ぎない点に注意する。`migrateLegacyCookies` はプロファイル初回作成時のみ実行されるため、上書きはファイル更新だけでは既存プロファイルに反映されず、一時プロファイルの Cookie を対象プロファイルの `CookieManager` へ明示的に転記（クリア → 注入 → flush）する必要がある。

- **`ProfileStore.deleteProfile` は、そのプロセスで一度でも読み込んだプロファイルには使えない**（`getProfile` / `getOrCreateProfile` を呼んだだけでも `IllegalStateException`）。そのため使い終えたプロファイルはその場では消さず、`clearSession` で Cookie とサイトのデータだけを消し、次回の起動時に削除する。対象は次の 2 つ。
  - 削除したアカウント（追加の取り消し・時間切れを含む）: Rust の `delete_account_data` などが `MainActivity.scheduleProfileDeletion` を呼び、`filesDir/pending_profile_deletions.txt` に記録する。記録できなければ `delete_account_data` を失敗にし、既存の「データフォルダの削除を再実行」でやり直す。アカウント ID は使い回されない（復元も現在のアカウントを保つ）ので、記録を取り消す処理は無い。
    記録の実行（`WebViewProfiles.deleteLeftovers`）は、Rust が現在の設定を確定した後に行い、登録されているものは消さずに記録だけを外す。削除を保存する前にメイン UI の描画プロセスが落ちると、アカウントが登録に戻り、設定を見ずに実行すると再認証後のログインまで消えるため。守るのは現在の設定にあるものだけで、直前の世代は見ない（削除した直後のアカウントが必ず残っている）。設定を確定できない起動では実行せず残す。再認証の転記でも記録を外す。
  - 再認証の一時プロファイル: 名前（`reauth-tmp-`）で判別するため記録しない。設定に関係しないので、`MainActivity.onCreate` でカラムを作る前に消す（`deleteReauthTemps`）。
- **登録の無いアカウントの片付け**（`commands/account/leftovers.rs`）: 削除の記録が無いもの（記録の仕組みを入れる前に削除したアカウント、ログインの途中でアプリが終了したアカウント）は、起動時に Rust が見つけて Kotlin（`MainActivity.removeAccountSessions`）に消させる。消しすぎると利用者のログインが失われるため、少しでも判定できなければ何も消さない。
  - 対象は `account-<小文字の UUID>` だけ。設定の復旧の結果が Healthy で、設定が保存済みで解析できるときに限る。
  - 登録アカウントが 0 件でも行う。以前は、失われた結果かもしれないとして止めていたが、外部サイトのカラムだけを使う端末で、残ったログイン状態を消す手段が無くなる。設定が壊れて失われたときは、壊れた設定の退避（`.bak`）に ID が残るので守られる。アカウントの ID は追加のたびに新しくなるため、登録の無い X のログイン状態が再び使われることは無い。
  - `settings.json*` のすべての世代（`.prev`・`.tmp`・`.bak`）を見て、アカウントかカラムとして現れるものは残す（利用者が手で戻せるため）。解析できない世代は文字列の一致で守り、読み取れない世代が 1 つでもあれば何も消さない。
  - プリセットの X のカラムは、削除したアカウントを参照したまま残るので守る理由にしない。外部サイトのカラムの参照だけを守る。
  - ログイン画面を開く前に、`<app_data>/pending_account_additions.txt` へ ID を書く。次の起動で登録が無ければ、登録アカウントが 0 件でも消す（追加の途中だったと分かっているため）。
  - 材料は `setup` の時点の写しと、`MainActivity.onCreate` で取った控え（`StoredAccounts`）だけを使う。後から読み直すと、いま追加しているアカウントを巻き込む。`setup` と `initContext` は別のスレッドで動き順序が決まっていないため、両方がそろった側で始める。
- **Rust の `accounts/account-<id>` と Kotlin の `accounts/account-<id>` は別の場所**。Rust は `dataDir`、Kotlin の `x_cookies.txt` は `filesDir`（`dataDir/files`）の下にある。
- **Cookie の転記は `writeXCookies` を通す**（`CookieTransfer.kt`）。`CookieManager.getCookie` は `name=value` しか返さず、そのまま `setCookie` すると、ホスト限定（`api.x.com` へ送られない）・`auth_token` がページの JS から読める・期限なしになる。対応端末では `CookieManagerCompat.getCookieInfo` で属性ごと読む。`x_cookies.txt` は `name=value` のままなので、復元時に既知の名前へ属性を補う。ページの JS が読む `ct0` には HttpOnly を付けない。

## ポップアップのブリッジが信じてよい値

`PopupSessionBridge` は、送信元のアカウント（ポップアップを作ったときの値）と URL（WebView の現在の値）をネイティブ側で確定する。メッセージの `accountId` / `url` は、ページのスクリプトが自由に書けるため読まない。例外はアカウントの切替先だけで、利用者の選択なのでメッセージの値を使い、登録済みかを Rust が確かめる。

常駐の投稿画面は、退避中だけでなく表示中も「再利用できる」と答える（`reshowTarget`）。投稿ボタンを続けて押すと、1 回目の画面が出た後に 2 回目が届き、「無い」と答えると Rust が 2 つ目を作る。Rust の排他（`lock_compose_creation`）は順番に処理するだけで、これは防げない。

## カラムとポップアップのリンクの扱い

`decideLinkNavigation`（`web/LinkNavigation.kt`）に集約している。

- 対象はメインフレームだけ。iframe の遷移はそのまま進める。
- X を開く WebView では、X 以外の http / https を外部ブラウザで開く。最初の URL が X 以外の WebView（外部サイトのカラム、リンクのポップアップ）では、http / https を中で進める（リダイレクトだけで外部ブラウザが開き、中身が空になるため）。
- 他のアプリへ渡すスキームは、デスクトップと同じ http / https / mailto / tel だけ。
- ログイン画面からの復帰（最初の URL の読み直し。`shouldRecoverFromLogin`）は、X を開く WebView だけで働く。外部サイトの中の「X でログイン」を戻さないため。
  - 未ログインで開くと、X は**ページを読み込まずに履歴を置き換えて**移る（2026-12-27 実測、ブラウザ）: `/home` → `/`、`/notifications`・`/search` → `/i/jf/onboarding/web?redirect_after_login=…&mode=login`。`/login`・`/i/flow/login` も `/i/jf/onboarding/web?mode=login` へ移る。`onPageFinished` は呼ばれないので、`doUpdateVisitedHistory` でも判定する。
  - 戻すのは、戻れる履歴が無い（最初に開いたページのままの）ときだけ。利用者が X のメニューからアカウントの追加を開いたときは履歴が増えるので、戻さない。Chromium は利用者の操作なしで足された履歴を `canGoBack()` に数えないので、CDP などから `pushState` で試すときは操作あり（`userGesture`）にする。
  - ログイン画面はパスを列挙せず、`/i/` 配下でログインの目印（末尾が `login`、`mode=login`、`redirect_after_login`）を持つものとする。`/` は、最初の URL が `/home` のときだけ対象にする（ログイン済みなら `/` は `/home` へ移るので、読み直しても行き先は同じ）。

`addDocumentStartJavaScript` も一致するすべてのフレームで動くため、init script は `topFrameOnly` で包む。関数で包むので、トップレベルの `var` はグローバルにならない（受け渡しは `window` のプロパティで行う）。

## カラムとポップアップのキャッシュ

`WebViewFactory` は `cacheMode` を意図的に `LOAD_CACHE_ELSE_NETWORK` にしている。期限切れでもキャッシュがあれば通信せずに使う指定で、アプリの再起動後の読み込みを速くするために入れた（2026-05、コミット `f3ddab64`）。既定の `LOAD_DEFAULT` に戻すと再起動後の表示が遅くなりうる。逆に、X の更新後に古い画面や資源が残る不具合を調べるときは、この指定を疑う（実際に残るかは確かめていない）。

## 動画ダウンロード（column WebViewへの新規JavaScriptブリッジ追加）

- 動画長押しメニュー（`video_long_press_menu.ts`）から Rust へダウンロード要求を送るため、column WebView にも popup と同様の `addJavascriptInterface` ブリッジ（`VideoDownloadRequestBridge`）を新設した。**column WebView には元々 Tauri IPC もこの種のブリッジも一切無かった**（モバイルタブバーの節参照）ため、column WebView に何らかの操作を Rust へ届けたくなった場合、popup 用ブリッジ（`PopupSessionBridge`）をそのまま転用することはできず、`ColumnWebViewManager.createColumnWebView` 内で個別に `addJavascriptInterface` を登録する対応が必要になる。今後同様のニーズが出た場合の前例として記録する。
- 保存処理は SAF（Storage Access Framework、`ActivityResultContracts.CreateDocument`）を使用。`registerForActivityResult` は **Activity 生成完了前（`onCreate` より前）に登録する制約**があるため、`MainActivity` のプロパティ初期化子で生成するクラス（`VideoDownloadController` / `FileChooserLauncher` / `BackupLaunchers`）のプロパティ初期化子で `ActivityResultLauncher` を宣言する必要がある。`onCreate` 内で呼ぶと実行時エラーになる。
- 順序の制御は Rust の `DownloadCoordinator`（`commands/video_download/android.rs`）に集約している: 通知の許可 → 保存先の選択（全ファイル）→ ダウンロードと書き込み（1 本ずつ）→ 完了・失敗の通知。Kotlin（`VideoDownloadController`）は 1 つずつの操作だけを行い、結果を requestId 付きで `AppBridge.onVideoDownloadReply` に返す。副作用を `DownloadPort` の裏に置いたので、順序と後始末は Windows の `cargo test` で検証できる。以前は「全部ダウンロードしてから保存先を聞く」順序で、動画が大きいほど保存先の選択画面が開くまで待たされた。
- 許可と保存先のダイアログは全要求で直列にする（保存ダイアログは同時に 1 つしか扱えない）。ダウンロードは保存先が決まった順に 1 本ずつ行う。結果待ちに時間制限は無いため、**画面の破棄では `PendingVideoRequest.destroy` が必ず `aborted` を返すこと**（返さないと以後の保存先の選択がアプリ再起動まで開かない）。
- SAF で得た URI の一時権限は、結果を受けた Activity が破棄されると失効する。保存先を選んでから書き込むまでに時間が空くため、選択時に `takePersistableUriPermission` で永続化し、書き込みの成功後か削除の後に解放する（永続権限はアプリごとに数の上限がある）。
- 保存先の文書は選んだ時点で空のまま作られる。失敗・中断したら削除する。ただし利用者は既存のファイルも選べるため、削除するのは空の文書と、空から書き始めた文書だけにする（`DestinationDeleter`。大きさが分からなければ消さない）。また、削除に対応していない保存先やプロセスの強制終了では空・途中のファイルが残る（許容）。
- X の動画がHLS配信のみ（mp4 progressiveが無い）場合、映像・音声が別々のHLSストリームに分離されている（fMP4/CMAF、`.m4s`セグメント）。ffmpeg等を同梱しない制約下では、映像・音声を1本の音声付き動画に多重化（mux）することはできず、別ファイルとして保存する設計にせざるを得ない。この制約は desktop 側にも共通する。

## 動画ダウンロード（進捗表示 + Foreground Serviceによるバックグラウンド中断対策）

- ダウンロードがバックグラウンドで中断される問題への対策として `VideoDownloadForegroundService` を新設した。Android 14(API 34)以降は `AndroidManifest.xml` で `android:foregroundServiceType` の明示宣言が必須（今回は `dataSync`）。`FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_DATA_SYNC` 権限に加え、通知表示には Android 13(API 33)以降 `POST_NOTIFICATIONS` のランタイム許可も必要。許可はダウンロードの操作のたびに、未許可なら保存先の選択より前に求める（2 回拒否されると OS が画面を出さなくなり、そのまま続行する）。拒否されても通知が出ないだけで保存は最後まで行う。当初は許可を求めず「許可されていれば出る」割り切りだったが、初期状態では進捗も結果も一切表示されず、利用者が成否を判断できなかったため改めた。
- 進捗通知の JNI は `total` を「不明なら 0 以下」のセンチネルで表し、Kotlin 側がその場合 indeterminate 表示にする（Option 型を JNI 越しに渡す煩雑さを避けるため）。JNI のメソッドシグネチャ文字列は手書きなので、引数を変えたら合わせる。
- 進捗の通知と Service は 1 つを共有する。終了を送るのは進行中と順番待ちがすべて無くなったときだけで、`ActiveGuard` の drop で減らすため、早期 return やパニックでも送り漏れない。Service の停止は必ず `stopSelf(startId)` で行う。引数なしの `stopSelf()` は直後に届いた次の開始ごと止め、`startForeground` が呼ばれずにクラッシュしうる。
- Android 12 以降は Foreground Service の通知の表示が遅らされることがあり、短いダウンロードでは何も表示されないまま終わりうる。`FOREGROUND_SERVICE_IMMEDIATE` を指定している。
- 進捗表示自体（desktop 側）は、Rust が要求元の WebView へ eval で知らせる（`inject-ipc-shortcuts-notes.md`「動画ダウンロード」）。Android は `download_video` を使わず、進捗は JNI で通知に出すため無関係。
- 完了・失敗の通知: 進捗の通知を終える前に出し、何も表示されない時間を作らない。Service を経由せず `VideoDownloadController` から直接、動画ごとに別の ID と共通の tag で出す（常駐させない。`ongoing=false` / `autoCancel=true`）。進行中が無い状態で次のダウンロードが始まったときに、tag で絞って前回分をまとめて消す。チャンネルは `IMPORTANCE_LOW` のままなのでヘッドアップ表示はしない。完了は保存先への書き込みが終わってから出す。
- 通知を表示できるかの判定は、`areNotificationsEnabled()`（Android 13 以降の未許可も含む）と、チャンネルの重要度が `IMPORTANCE_NONE` でないことの両方で行う。チャンネルは最初のダウンロードまで作られないため、未作成は「表示できる」とみなす。2 回拒否されると許可の画面が出なくなるので、復旧の入口としてアプリ設定に案内を置いている（`settings-panel-navigation-notes.md`「通知がオフのときの案内」）。
- 通知チャンネルの作成は `VideoDownloadNotifications.kt` に共通化した。ダウンロードが開始前（payload 解析・計画の失敗など）に失敗すると Service が一度も起動せずチャンネルが作られておらず、チャンネルの無い通知は捨てられて何も出ないため、失敗の通知側でも作成を保証する必要がある。
- Service に FAIL アクションを足さなかったのは、`ACTION_FINISH` で `stopSelf` した後の `startService` はバックグラウンドからの起動制限で失敗しうるため（失敗の通知は Service の寿命に依存させない）。
- ポップアップの「動画をダウンロード」ボタン（`popup_toolbar.ts`）は、Android では `__mcxPopupBridge` に `downloadVideo` を送り、`PopupSessionBridge` → `AppBridge.onVideoDownloadRequest` で長押しメニューと同じ Rust 処理に渡る。ブリッジも Tauri IPC も無い（届ける手段が無い）ポップアップではボタンを出さない。以前は desktop 専用コマンド `download_video` を呼んでいたため、Android では押しても無反応だった。

### 既知の挙動: 同名で再保存すると「(1)」が付き、保存直後に一時 0B に見える（OS 仕様・記録のみ）

- 保存は SAF `ActivityResultContracts.CreateDocument("*/*")`（`VideoDownloadController.createDocumentLauncher`）で文書を作成し、ダウンロードの後に `openOutputStream` + `copyTo`（`writeToDestination`）で一時ファイルの中身を書き込む。
- 同じ名前の動画を再保存すると、保存先に同名があるため名前の末尾に「(1)」が付く。また、文書の作成からダウンロードとコピーの完了までの間は 0B のファイルとして見える。どちらも OS（DocumentsUI / ドキュメントプロバイダ）の仕様で、アプリは介入できない。`IS_PENDING` は MediaStore へ直接書く場合専用で、SAF には使えない。
- コピーは UI スレッドの外で行う（大きいファイルで画面が固まるのを防ぐ）。

## 文字列リソース（多言語）

- 利用者に見えるネイティブ文言は `app/src/main/res/values/strings.xml`（既定＝英語）と `res/values-ja/strings.xml`（日本語）で管理する。**端末の言語に従い、アプリ内の `language` 設定とは独立**（動画ダウンロードの進捗の通知＝`VideoDownloadForegroundService`、完了・失敗の通知＝`VideoDownloadNotifications.kt` など）。`app_name` / `main_activity_title` は既定のみ。
- 追加手順: ①両方の `strings.xml` に同じキーを追加（書式付きは `%1$d` の位置指定子を揃える。`%` 自体は `%%`）②コードは `getString(R.string.…)` で参照し、日本語・英語を直書きしない ③日本語側の文言一覧は `StringResourcesTest` の期待表にも追加する。R クラスのリソース ID は ProGuard の keep 不要。
- `StringResourcesTest`（キー集合・書式指定子の一致、既定側に日本語なし、日本語の現行文言、通知サービスへの日本語直書きなし）と `VideoDownloadProgressTextTest`（`buildProgressText`）が検証する。注意: テストは `strings.xml` を `File` で読むため Gradle の入力に含まれず、リソースだけ変えると `testUniversalDebugUnitTest` が UP-TO-DATE になる。手元で確認するときは `:app:cleanTestUniversalDebugUnitTest` を併用する。

## reqwest 等ネイティブ依存クレートの Android クロスビルド

- `rustls` の aws-lc-rs プロバイダが依存する `aws-lc-sys` crate は Android ターゲットのビルド時にネイティブ C コードのコンパイルが必要で、`ANDROID_NDK_HOME`（または `NDK_HOME`）環境変数と NDK の `clang` が見つからないとビルドに失敗する。**`cargo check`（デフォルトのdesktopターゲット）だけでは検出できず**、`cargo check --target aarch64-linux-android` や実際の `pnpm tauri:android:build[:debug]` を通さないと問題が判明しない。ローカル開発機でこの手のネイティブ依存クレートを新規追加した場合は、Androidターゲットでのビルドも一度は試すこと（Android SDK/NDK が `AppData/Local/Android/Sdk` 等にインストール済みでも、シェルの環境変数 `ANDROID_HOME` / `ANDROID_NDK_HOME` が未設定だと同じエラーになる点に注意）。`aws-lc-sys` は Windows ホストで NDK 29 + API 24 の clang を使い、cmake / NASM 無しでビルドできた。
- Android ターゲットの `cargo check` / `clippy` には、`ANDROID_NDK_HOME` に加えて `CC_aarch64_linux_android` / `AR_aarch64_linux_android` / `CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER`（NDK の `aarch64-linux-android24-clang(.cmd)` と `llvm-ar`）の設定が必要。
- **reqwest の TLS 設計（0.13）**: 設定は `src-tauri/src/http_tls.rs` に集約している。
  - 暗号プロバイダは aws-lc-rs を使う（`rustls` 0.23.48 以降の aws-lc-rs プロバイダは耐量子の鍵交換 `X25519MLKEM768` を最優先し、ring のプロバイダは非推奨）。`rustls` の直接依存は、必要な feature だけを明示するため `default-features = false` を維持する。Android に ring が入らないことは `cargo tree -i ring --target aarch64-linux-android` が該当なしになることで確認する（desktop は `tauri-plugin-updater` が有効化するため ring も依存に残る）。
  - `rustls-no-provider` はプロバイダ未設定だと `ClientBuilder::build()` が panic する。**reqwest クライアントを新設するときは必ず `http_tls::configure_tls` を通す**（aws-lc-rs の install と Android の証明書設定を担う）。
  - **`lib.rs` の `run()` の先頭（`tauri::Builder` より前）で `http_tls::ensure_crypto_provider()` を呼ぶ。消さないこと。** Tauri の mobile の開発ビルド（`tauri android dev`）は dev サーバーへのプロキシ用に reqwest クライアントを自前で作り、これは `configure_tls` を通らない。feature unification で `rustls-no-provider` が適用されるため、未設定だと起動直後に `No rustls crypto provider is configured` で panic する（SIGABRT）。埋め込みアセットを使う debug / release ビルドでは症状が出ないので、起動処理に関わる reqwest / Tauri の更新時は開発起動も確認する。また `tauri-plugin-updater` は既定のプロバイダが未設定だと ring を install するため、この先頭呼び出しを消すと desktop の既定が変わり得る。
  - desktop は OS の証明書ストア（rustls-platform-verifier）で検証する（0.12 までの同梱ルートから変更）。
  - Android は platform-verifier の JNI 初期化・Gradle・ProGuard を避けるため、同梱ルート証明書（`webpki-root-certs`）だけを `tls_certs_only` で信頼する。Android では `tls_certs_merge` / `add_root_certificate` がビルドエラーになるので使わない。
- `#[tauri::command]` に `#[cfg(desktop)]` を付けたコマンドを `generate_handler!` マクロへ登録する際は、マクロの引数リストの中でもそのコマンドの直前に同じ `#[cfg(desktop)]` を付ける必要がある。付け忘れると、Android ビルド時に「そのコマンドが `mobile` cfg では存在しない」ため `generate_handler!` がマクロ展開に失敗し `cannot find __tauri_command_name_<cmd>` のようなコンパイルエラーになる。**これも `cargo check`（desktopターゲット）では検出されず、Android向けビルドで初めて顕在化する**。新規コマンドを `#[cfg(desktop)]` 限定で追加したら、`generate_handler!` 側にも同じ `#[cfg]` を付け忘れていないか確認すること。

## 端末引き継ぎ（Auto Backup / 端末間転送）

- Android 標準の Auto Backup for Apps（`allowBackup` + `bmgr` 経由の転送）に乗せてログインセッション（WebView Cookie 等）を含む完全引き継ぎを実現している。デフォルト（`allowBackup=true`、除外ルール無し）のままだと `app_webview`（WebView Profile API のプロファイルストレージ）が実機で数百 MB 規模に肥大化し、Auto Backup の 25MB クォータを超過して **バックアップ自体が丸ごと失敗する**（`bmgr backupnow` が `Size quota exceeded` を返す）。肥大化の99%以上は WebView の Service Worker CacheStorage / Shared Dictionary cache（x.com のオフラインキャッシュで、破棄しても再生成されるだけで実害なし）。
- XML 宣言的なバックアップルール（`dataExtractionRules` / `fullBackupContent`。本リポジトリには置いていない）の `path` 属性は**ワイルドカード・正規表現非対応**（Android 公式ドキュメント明記）。WebView のプロファイルディレクトリ名は `Default` / `Profile 1` / `Profile 2` ... とアカウント数に応じて動的に増減するため、XML の固定パス列挙では将来のアカウント追加に対応できない。そのため XML 宣言的ルールではなく、カスタム `BackupAgent`（`MultiColumnXBackupAgent`）を実装し、`onFullBackup(FullBackupDataOutput)` 内で `BackupFileSelector` がディレクトリ名の完全一致（`Service Worker` / `Shared Dictionary` を深さ不問で除外等）により対象ファイルを再帰選定し `fullBackupFile()` で個別登録する方式にした。**`super.onFullBackup()` は呼ばないこと**（呼ぶと XML ルールベースの規定動作＝全ファイル対象に戻ってしまい、除外ロジックが無意味になる）。
- `MultiColumnXBackupAgent` は `android.app.backup.BackupAgent` を継承しフレームワーク依存のため JVM 単体テスト対象外。ロジックの本体は `BackupFileSelector`（`java.io.File` のみ依存の純粋関数）側に切り出してあり、そちらでユニットテストしている。
- **`android:backupAgent` でカスタムエージェントを指定するだけでは `onFullBackup()` は呼ばれない。`android:fullBackupOnly="true"` を明示しない限り、常に鍵バリューAPI（`onBackup()`）にフォールバックする**（Android公式仕様。デフォルト値は `false`）。この属性を付け忘れると、`bmgr backupnow` は `Success` を返し続ける（鍵バリューAPI側が空実装で正常終了するだけ）ため、**「Successが返る」ことは実装が機能している証拠にならない**。実際に本プロジェクトでも一度この状態でコミットしてしまい、後続の検証で発覚した（後述）。

### 検証するときの注意（手順: `.claude/skills/autonomous-manual-test/procedures.md`）

Google の実クラウドバックアップ・実機間 D2D 転送を使わず、ローカルトランスポート（`bmgr`）で検証する。

- **「除外ロジックが実際に機能しているか」を判別できる検証をすること。** `bmgr backupnow` が `Success` を返すだけでは、鍵バリューAPI（空実装）が正常終了しただけの可能性を否定できない。`adb logcat` に `Package <pkg> with progress: X/Y` が出ることで `onFullBackup()` 経由の転送を確認し、除外対象ディレクトリに 25MB クォータを超えるダミーファイルを置いて `Success` になること・復元後（起動前）に除外対象が空であることを確認する。**アプリを起動する前に確認すること**（起動すると WebView が再初期化し、ディレクトリが自然に再生成されて判別できなくなる）。リリースビルド（`run-as` 不可）では、`progress` ログの有無と復元後に起動できることで代替する。
- **検証の前には必ず `bmgr wipe` で古いバックアップセットを消すこと。** 省略すると、`backupnow` が実際には何も転送していなくても、トランスポートに残っていた古いセットが `restore` で復元され、md5 が一致して成功したように見える誤検証になる。実際に `fullBackupOnly` 漏れ（上記）をこの誤検証で見逃しかけた（鍵バリュー API の空処理で `Success`、復元後は新規インストールと見分けがつかない空の状態になる）。`Success` や md5 一致だけを根拠にせず、wipe・`progress` ログ・ダミーファイル検証を併用する。
- `pm clear` 直後や、署名の異なるビルドの入れ替え直後はアプリが force-stopped 状態になり、`bmgr backupnow` が `Backup is not allowed` で失敗する。事前に一度 `am start` で前面起動する。
- **既知の制約**: 実際の Google アカウントのクラウドバックアップおよび実機間 D2D（Quick Switch / ケーブル移行）が `BackupAgent.onFullBackup()` を同一経路で通るかは、ローカルトランスポートの検証だけでは裏付けられていない（Android バージョンによる挙動差の可能性）。また、これまでの検証はダミーファイル・空マーカーによる合成データのみで、**ログイン済みの複数アカウントを持つ状態でのバックアップ→復元ラウンドトリップは未実施**。リリース前に実機 2 台で端末移行フローを手動確認する際に併せて確認すること。

## カラムとスワイプバーの配置値の px 換算

- Rust 経由で届くカラムとスワイプバーの配置値は、メイン UI の CSS px。`resources.displayMetrics.density` ではなく、メイン WebView の実際の倍率（`WebView.scale`）で px に換算する（`util/CssPx.kt`。倍率の取得元は `MainActivity.mainCssScale`）。倍率が使えない値のときだけ density に戻す。
- 理由: 折りたたみ端末の左右分割で、メイン UI の倍率は 2.625 なのに 2.0 倍で配置されて小さく表示された画像が報告された（カラム幅 854px = 427×2.0。正しくは 1120px）。この端末がなぜ 2.0 を渡すのかは未確認。
- 再現: Android 16 エミュレータの標準の画面分割では食い違いは起きず、アプリの resources の密度だけを 320dpi に上書きすると再現した。その状態でも `WebView.scale` は起動直後・分割直後とも 2.625 で、`devicePixelRatio` と一致した。
- `SwipeBarOverlayView` / `MediaLayerView` / メイン UI 異常終了の案内の dp は、ネイティブ側だけで完結する寸法なので対象外。
- 換算の取得元は `CssPxScaleContractTest` が検査する。

## 複数カラム表示（列数設定）

- 有効列数 = `min(設定値, floor(幅dp / 300), 登録数)`。設定値は 2〜6 にクランプ。幅 600dp 未満は常に 1 列。
- 数値の決定: 1 列あたり最小幅 300dp、列数の上限 6、600dp 未満は 1 列（従来の 2 カラム表示の下限 `MOBILE_TWO_COLUMN_MIN_WIDTH` を維持）は Issue #218 の仕様検討で決めた値。変更する場合は `gridLayout.ts` の定数と本節を合わせて更新する。
- 起動時の復元（`restoreMobileColumns`）は、配置の前に `is_webview_profile_supported` を呼んで対応判定を待つ。判定（`useAppBootstrap`）は非同期で復元より後に終わることがあり、その状態で配置すると対応端末でも最初が 1 列になり、タブを押すまで 2 列に戻らなかった（v0.9.3 以前からの競合。コールドスタート・メイン UI の描画プロセス復旧の直後に出る）。
- 窓の規則: アクティブ位置から連続 N 列を表示。末尾付近では窓が左へずれ、最後のカラムが右端に来る。n=2 は従来の固定 2 カラム配置と一致する（回帰させないこと）。
- 設定変更の反映: 設定を購読せず、設定パネルを閉じたときの `recalculateAllBounds` → `setActiveColumn` 経由で再配置される（ストア更新 → ダイアログを閉じる、の順序に依存）。

## メディアのポップアップ（複数カラム表示時）

Android では、画像・動画のポップアップ表示（全画面）を**複数カラム表示中だけ**有効にする。1 列表示（スマホ・回転後・分割画面）では従来どおりカラム内で開く。設定は既存の `imagePopupEnabled` / `videoPopupEnabled`（アプリ設定のメディアカテゴリ。Esc で閉じる設定は Android では出さない）で、有効条件は「設定 ON かつ複数カラム表示中」。

### 複数カラム表示フラグは Kotlin だけが持つ

- 値の源泉は `useMobileColumns` が `mobileColumnLayout` の結果から `isMultiColumnLayout(layout)`（表示中が 2 枚以上）で求める。実効列数と常に一致する単一の定義になる。`setActiveColumn`（回転・設定変更・スワイプで通る）と `restoreMobileColumns`（カラム作成前）で同期する。
- **init script に作成時の値を埋め込んではいけない**。column WebView の init script は `addDocumentStartJavaScript` で作成時に固定され、リロード（手動更新・`applyColumnScale`・ログイン復旧）のたびに再実行される。埋め込み値や eval だけの上書きだと、「2 列で作成 → 回転で 1 列 → リロード」で作成時の `true` が復活し、1 列なのにポップアップが開く。
- そこで Kotlin が唯一の保持者となり、(a) 既存文書へ `evaluateJavascript`、(b) 各カラムの小さな document-start script（`window.__mcxMultiColumnActive = <bool>;`）を `ScriptHandler.remove()` → 再追加で差し替え、(c) 新規カラム作成時（`registerColumn` が現在値で登録）と `showColumnWebView`（paused 中の eval 取りこぼしの保険）で再適用する。UI スレッドで直列化するので作成と更新が競合しない。値が変わったときだけ配布し、既定は無効。
- `columnBuildSignature` に列数を入れない（回転のたびに全カラムが再構築される）。設定（画像／動画の ON/OFF）の変更は、既存どおり署名差のカラムの再構築で反映する。
- `setMediaPopupActive` は JNI から呼ぶため `proguard-rules.pro` の keep ルールが必須（リリースビルドでしか症状が出ない。上の「ProGuard keep ルールの同期」参照）。

### 要求の経路（column → ネイティブ → Rust）

column の JS から `MediaPopupBridge(columnId)` → `AppBridge.onMediaPopupRequest` → JNI → `open_media_popup_from_android` → 共通関数 `open_media_popup_mobile`（mobile 版 `open_popup_window` と共用）の順に渡る。

- **送信元カラムを JS に申告させない**。`MediaPopupBridge` が閉包で持つ `columnId`（= Rust の registry ラベル）を使い、ポップアップは送信元カラム自身のアカウントで開く（`ApiRateLimitBridge` と同型）。
- 既存のレート制限ブリッジ（`ApiRateLimitBridge` / `onApiRateLimitReport`）には、自動更新の自動停止用のタイムライン応答（payload の `kind: "timelineResponse"`）も同じメッセージ型で流れ、Rust 側で振り分ける（Kotlin・JNI 名・ProGuard は変えていない）。
- JNI 経由は `require_registered = true` で、URL を `validate_media_page_url`（https + X ホスト + パスが `/<user>/status/<id>/photo|video/<n>` または `/i/status/<id>[/photo|video/<n>]`）に限定し、`column-` で始まらないラベル・registry 未登録のラベル（削除済みカラム等）を拒否する。侵害された column の JS から任意 URL を開かれないための再検証であり、Tauri コマンド版（`require_registered = false`）は従来の `validate_media_popup_url` のまま。
- ポップアップ生成は UI スレッド同期を伴うため、JNI ハンドラは `tauri::async_runtime::spawn` へ逃がして即 return する。ダブルタップで 2 枚開かないよう、`MediaPopupBridge` は同一 URL の要求を 1 秒（`DUPLICATE_WINDOW_MS`）以内なら無視する。
- JS 名 `__mcxMediaPopupBridge` は `ColumnWebViewManager.kt`（`MEDIA_POPUP_BRIDGE_JS_NAME`）と inject で一致させる。新ブリッジにしたのは、`VideoDownloadRequestBridge`（動画 DL 専用）へ相乗りすると責務が混ざり、JS 名＝権限境界の単位も分けにくくなるため。

### inject 側の判定

- `image_popup`（`inject/_src/image_popup.ts`）を mobile にも注入する。デスクトップとの区別は、mobile の config にだけ付く `mediaPopupRequiresMultiColumn: true`（`inject/mod.rs` の `config_script`）による**明示的なプラットフォーム判定**で行う（ブリッジの有無から推測しない）。
- 有効判定 `isMediaPopupEnabled`（`video_long_press_menu.ts` に独立実装の `isLongPressMediaPopupEnabled` があり、同期テスト `media_popup_gate.contract.test.ts` で一致を保つ）: デスクトップは従来どおり設定だけで決まる。Android は「設定 ON かつ `__mcxMediaPopupBridge` がある かつ `__mcxMultiColumnActive === true`」のときだけ有効。**ブリッジが無ければ横取りしない**（カラム内の通常遷移へフォールバック）。判定はクリック時・メニュー表示時に毎回評価し、回転による変化に追従する。
- 動画サムネイル（再生ボタン外）のタップ横取り（`findPlayButtonForMediaTap`）は Android（`mediaPopupRequiresMultiColumn`）でのみ行う。デスクトップの DOM では未検証のため。

### 実 X DOM の実測知見（2026-11-25、Pixel_9 エミュレータ・WebView Chrome 153・ログイン済みホームカラム）

- 画像: `a[href*="/photo/<n>"]` が `div[data-testid=tweetPhoto]` を内包する。タップは `a` への click として document capture に届く（isTrusted）ため、既存の `classifyMediaHref` がそのまま使える。引用 RT 内の画像も同形式。
- タイムラインの動画: `<video>` も `videoComponent` も `a[href*="/video/"]` も無い。`img`（サムネイル）+ `div[data-testid=previewInterstitial] > button[data-testid=playButton]` で、playButton は `<a>` に包まれない。**サムネイル画像（ボタン外）をタップしても target は `img` で、`<a>` も playButton も経由せず X が `/<user>/status/<id>/mediaViewer?...` へ遷移する**ため、playButton への click 判定だけでは拾えない。→ `previewInterstitial` を含む最小のプレビュー領域から playButton を辿る（領域が article・引用コンテナ・本文やリンクを含む場合、`previewInterstitial` が 1 つでない場合は対象外にして誤マッチを避ける）。
- 引用 RT 内の動画: 引用コンテナ内に `a[href]` も時刻リンクも無い（同じ `previewInterstitial` 構造）。引用元ツイート ID は React fiber から取る（`extractQuotedTweetId`。実機での id 取得は未検証）。
- 長押し: 動画サムネイルの 1 秒長押しで `contextmenu` は発火するが、`video_long_press_menu.ts` は `closest('[data-testid="videoComponent"]')` を要求するため、**タイムラインのサムネイル状態ではこのメニューは出ない**（videoComponent は mediaViewer 内で出現する）。メニューの項目表示条件は同じ有効判定を使う。メディアの拡大表示が ON のときは、サムネイル状態でも長押しでネイティブのメニューが出る（下の「メディアの拡大表示（長押し）」）。
- `/<user>/status/<id>/video/1` を直接開くと動画表示ページとして機能する（自動再生はされず playButton が出る）。ポップアップの組み立て先 URL として有効。複数動画ツイートの `/video/<n>` の n は未確認。
- GIF の `/video/1`（2026-11-26 実測）: `<video>` は最初無く、`previewInterstitial` 内に「このGIF画像を再生」の `playButton` が出る。手タップは playButton 内 `svg path` への trusted な pointerdown→touchstart→pointerup→touchend→mousedown→mouseup→click で、click の約 20ms 後に `<video>`（`tweet_video/*.mp4`）が現れて再生される。
- GIF ポップアップは自動再生の click が一度効いて `<video>` が現れても、約 0.7 秒後に X が再描画して `<video>` が消え playButton が元に戻る（通常動画では起きない）。`popup_video_autoplay.ts` は再生確認（`finish`）後も 1 秒間隔・最大 8 回、「video が無く playButton がある」ときだけ押し直す（video があれば押さないので一時停止は上書きしない）。2 回目の click で再生が続く（実機 5/5）。

### 不採用にした案

- **column 内 JS が `innerWidth` と `screen.width` から自己判定する案**（IPC 不要）: 分割画面や Android 16 のデスクトップウィンドウではウィンドウ幅 < `screen.width` になり、1 列でも「複数列」と誤判定する。2 列と 3 列の境界も端数に弱く、`mobileColumnLayout` と食い違う。
- **既存の `VideoDownloadRequestBridge` への相乗り**: 上記のとおり責務と権限境界が混ざるため新ブリッジにした。

### 検証手順

エミュレータ（タブレット AVD、幅 600dp 以上）での確認と、リリースビルド（R8）で `setMediaPopupActive` が呼べることの確認が必要（手順: `.claude/skills/autonomous-manual-test/procedures.md`）。

## メディアの拡大表示（長押し）

設定 `mediaPreviewEnabled`（既定は OFF）が ON のとき、投稿の画像を長押しすると画面全体の拡大表示を出し、動画と GIF を長押しすると「拡大表示」「動画をダウンロード」「動画をポップアップで表示」のメニューを出す。列数は条件にしない（1 列でも出る）。OFF のときは起動スクリプトに含めないので、従来の長押しの挙動のまま。PC のホバーと共有する部分と違いは [media-preview-notes.md](media-preview-notes.md)。

### 要求の経路

1. 起動スクリプト: カラムは設定が ON なら `media_preview.js` を含める。ポップアップは `popup_media_preview_script` が目印 `window.__mcxMediaPreviewAndroid=true` と一緒に足す。エントリは `mediaPopupRequiresMultiColumn` かこの目印で Android と判断する（ブリッジの有無から推測しない）。ブリッジの有無は指を置くたびに確かめ、無ければ何も横取りしない。
2. inject: きっかけはシステムの長押し（`contextmenu`）。指が 10px を超えて動く、2 本指、押している間のスクロール、直前のスクロールから 150ms 以内に置いた指（勢いのついたスクロールを止める操作）では出さない。対象に触れている間は `contextmenu` を `window` の capture で `preventDefault` + `stopImmediatePropagation` し（既存の動画の長押しメニューを出さない）、`dragstart` / `selectstart` も止める。画像は直接の拡大表示（`mode: "preview"`）、動画と GIF はメニュー（`mode: "menu"`）を要求する。
3. `MediaPreviewBridge`: 受け取った 1 通は解析より前に長さ（payload の上限の 2 倍＋余裕）を確かめ、文字列でないメッセージ・読めない JSON・`payload` が文字列でないものは例外にせず捨てる（`readMediaPreviewMessage`）。そのうえで payload が 65536 文字以下、直前の受付から 500ms 以上、payload の `requestId` が読め、指の記録の裏付けがある要求だけを通す。送信元は JS に申告させず、閉包の id を使う。投稿ウィンドウには公開しない。
4. 指の記録（`MediaGestureGate`）: 指が乗っている場合は押下から 300〜5000ms、離した後の場合は 300ms 以上押していて離してから 300ms 以内。2 本指は拒否し、**別の WebView に同時に置かれた指も 2 本指とみなす**（10 秒より古い記録は数えない）。置いた位置からシステムの touch slop（`ViewConfiguration.scaledTouchSlop`）を超えて動いた押下も拒否する。**1 回の押下から受け付けるのは 1 つ**で、受け付けた要求番号と時刻を記録する。
5. Rust（`build_layer_spec`）: 送信元ラベルが `column-` / `popup-`、設定が ON（要求のたびに読む）、payload の大きさと要求番号の範囲、URL のホスト（`preview_media::url`）、`mode` と種類の組み合わせを確かめる。ダウンロードの内容は、メニューで variants が 1〜32 件かつ全件が許可ホストの場合だけ残す。ポップアップの URL は、メニューで送信元がカラムかつ `validate_media_page_url` を通る場合だけ残す（どちらも落とすのは項目だけで、要求は失敗にしない）。
6. `MediaLayerHost.showMediaLayer`（`MainActivity.showMediaLayer` から委譲）: 内容を読めて、送信元が表示中のカラムか最前面のポップアップで、アプリが前面（`isInForeground`）の場合だけ出す。**表示する時点でも `MediaGestureGate.confirmShow` で、受け付けた押下が同じ要求番号のまま続いていて、受け付けから 1500ms 以内で、2 本指にも slop 超の移動にもなっていないこと**を確かめる（Rust を往復する間に指が置き直された要求を出さない。離した後でも期限内なら出す）。出ている間の要求は無視する（同時に 1 つ）。
   - 要求の番号はページの申告だが、指の記録との突き合わせにだけ使う。同じ番号を使い回しても、結果は「本物の長押しの 1 回分」を超えない。
7. 出したら、長押し中の WebView の操作を取り消す（`cancelSourceGesture`: 合成した `ACTION_CANCEL` を `onTouchEvent` へ渡し、指が離れるまで残りの操作を渡さない）。

### 重ね表示

- **WebView を使わず、ブリッジも付けないネイティブの View**。`contentRoot` へ全画面で足す。重なり順は「拡大表示 > popup > スワイプバー > column > main」（`restoreOverlayOrder`）。触れた操作はすべて受け、下の画面へ渡さない。
- **長押しメニュー**: 指を置いた画面座標（ページの申告は使わない）に置き、はみ出す軸は反転する（inject の `computeLongPressMenuPosition` と同じ規則）。項目は「拡大表示」が常に、「動画をダウンロード」は内容がある場合、「動画をポップアップで表示」は URL があり、送信元がカラムで、複数カラム表示中（`mediaPopupFlagSync.active`）の場合。inject 側も動画ポップアップの設定と複数カラム表示を確かめて URL を付ける（`window.__mcxVideoMenuInfo.popupUrl`）。ダウンロードとポップアップは既存の経路（`onVideoDownloadRequest` / `onMediaPopupRequest`）を使い、Rust が再検証する。
- **メニューの閉じ方**: 項目の外をタップ（指を離した時）、10dp を超える移動、接触の取り消し、端末の戻る操作。指を置いた時点では閉じない。
- **画面の左右端から始まった接触（`MenuDismissDetector`）**: システムのジェスチャー領域（`systemGestures()` の left / right）から始まった接触は、**移動と取り消しでは閉じず、指を離した時だけ閉じる**。戻るジェスチャーの指の動きでメニューが先に閉じると、続く戻る操作が下の画面に効いてしまうため。
- **拡大表示**: 黒い背景に、画面に収まる大きさまで拡大して全体を表示する（PC の「画素数の 2 倍まで」の上限は無く、PC の最大サイズ設定 `mediaPreviewMaxSize` の対象外）。指を動かさない 1 本指の短いタップ（500ms 未満、10dp 以下）か端末の戻る操作で閉じる。スワイプ・ピンチ・長押しでは何もしない。重ね表示が受けていない接触（開いたときの長押しの指の残り）はタップにしない。
- **画像の読み込み**: ディスクに書かず、キャッシュ・Cookie・Referer・独自ヘッダを使わない。リダイレクトは追わず、200 だけを成功にする。接続のタイムアウト 15 秒、1 枚の読み込み全体で 30 秒、16MiB まで（`Content-Length` が分かるときは読み始める前に断る）。元の画素数が 64M を超える画像と大きさが分からない画像は読まず、読み込み後の画素数は 12M 以下になるよう縮める。長辺は画面の長辺の 2 倍と 4096 の小さい方を超えないよう間引く（`mediaSampleSize` は縮小後の長辺を切り上げて比べる）。取り消し・全体の期限・Activity の終了（`onDestroy`）では接続を `disconnect` し、読み込みのスレッドを止める。接続を切る処理は main でなく専用のスレッドで行う。
- **動画**: `VideoView` で先頭から繰り返し再生する。GIF と、設定「拡大表示の動画の音を出す」（`mediaPreviewSound`）が OFF の動画は無音にし、API 26 以上では `setVideoURI` より前に `AUDIOFOCUS_NONE` を指定する（他のアプリの音を止めない）。音の値は `LayerSpec.sound`（メニューを出す時点の設定で固定し、メニューの「拡大表示」を選んでもその値のまま。ページの申告は使わない）→ `MediaLayerSpec.sound` → `playsSilently()` の順に渡る。欠落時は音あり。再生開始は描画開始の通知で判定し、通知が来ない場合に備えて準備完了の 1 秒後にも再生中かを確かめる。エラーは自前で扱い、OS のダイアログを出さない。`setVideoURI` にはヘッダ `android-allow-cross-domain-redirect: 0` を付け、別のドメインへのリダイレクトを辿らせない（端末の MediaPlayer が解釈するかは実機で未確認）。
  - **API 24〜25 の制約**: `VideoView` はその版では `openVideo` のたびに無条件で音声フォーカスを要求する（`setAudioFocusRequest` が無い）ため、無音の GIF や、音なし設定の動画でもほかのアプリの音が止まりうる。直すには `VideoView` をやめて `MediaPlayer` と Surface を自前で組む必要があり、実機で確かめられないため行わない。
- **失敗**: 本体が読めなければサムネイルに「読み込めませんでした」（画像）/「再生できません」（動画・GIF。mp4 が無い場合は最初から）を重ねる。サムネイルも本体も表示できなければ閉じる。
- **文言**: Rust の `ui_text` が保存済みの表示言語で作る（Android の文字列リソースは端末の言語に従うので使わない。ページからも受け取らない）。

### 閉じる経路と、ページへの通知

ページは要求した時点で `window.__mcxMediaPreviewHold` を true にして自動更新を次の周期へ持ち越す。要求は黙って捨てられうる（ブリッジの上限・間隔・指の記録、JNI、Rust の拒否、Kotlin の解析、非表示や背景、ほかの重ね表示の表示中、表示時の押下の確認）ため、ページは要求を**応答待ち**（直近 4 件。2000ms の時間切れ）と**表示中**に分ける。

- ネイティブは表示を受け付けた直後に `onShown(requestId)` を送る（どの閉じた通知より先に届く）。ページは `onShown` で応答待ちを表示中にし、持ち越しを続ける。表示中が既にあれば、先にその一時停止を元に戻す（通知が届いていなかった場合の整理）。
- 応答待ちが 2000ms 返らなければ、表示中も期限内の応答待ちも無い場合に限り持ち越しをやめる（要求の情報は残すので、遅れて届いた `onShown` で持ち越しが戻る）。
- `onPlaying`（GIF では送らない。音なし設定の動画でも送り、同じカラムの対象の動画と音が出ているほかの動画を一時停止する）・`onClosed`・`onPopupSelected` は**表示中の要求の番号とだけ**照合する。A の応答待ちの間に B を出して A だけが表示されても、A の通知が効く。
- `touchstart` で持ち越しを下ろすのは、表示中が無いときの予備だけ（表示中はページに指が届かない）。

| きっかけ                                                                                 | 重ね表示             | ページへの通知                                                                     |
| ---------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------- |
| タップ・戻る・メニューの外の操作、画面の向きや大きさの変化、サムネイルと本体の両方の失敗 | 閉じる               | `onClosed`（動画を再開し、持ち越しをやめる）                                       |
| 「動画をダウンロード」                                                                   | 閉じてから保存の要求 | `onClosed`                                                                         |
| 「動画をポップアップで表示」                                                             | 閉じてから開く       | `onPopupSelected`（カラムの対象の動画を止め、持ち越しをやめる）                    |
| バックグラウンド（`onPause`）                                                            | すぐ閉じて音を止める | `onClosed` を保留し、`onResume` で送る（背景でカラムの動画を再開して音を出さない） |
| カラムの非表示（`hideColumnWebView` → `sourceHidden`）                                   | 閉じる               | `onClosed`（WebView は残るため）                                                   |
| 送信元の削除、ポップアップを閉じる・隠す（`forgetMediaSource`）                          | 閉じる               | 送らない（知らせる先が無い）                                                       |

- 自動更新の持ち越しは、表示中の要求の `onClosed` / `onPopupSelected`、`dispose`、応答待ちの時間切れ（表示中が無い場合）、表示中が無いときの `touchstart` でやめる。ただし期限内の応答待ちがあれば続ける。`touchend` / `touchcancel` ではやめない（ネイティブの取り消しがページに `touchcancel` として届くため）。ページの読み込み直しやアプリの再起動では、新しい文書にフラグが無い。
- 回転や画面の大きさの変化では Activity が作り直されない（manifest の `configChanges`）ので、`onConfigurationChanged` で `ScreenShape`（向きと dp の大きさ）を比べて閉じる。テーマだけの変化では閉じない。

### 設計判断

- **きっかけを自前の 0.5 秒タイマーにせず、システムの長押しにする**: 長押しが成立した後は指を離しても `click` が出ず、勢いのついたスクロールを止める操作では発生しないことを実測した。自前のタイマーはスクロールを止める操作で誤って出うるうえ、システムの成立より先に出ると指を離した時の `click` が漏れる。長押しと認識する時間は端末の設定に従う。10px・2 本指・直前のスクロールの条件は inject でも判定する（jsdom で試せる）。
- **重ね表示を WebView にしない**: ディスクのキャッシュ・Cookie・スクリプト・遷移が構成上存在せず、閲覧の跡を残さないことが端末の WebView の機能（Profile API の有無）に依存しない。ネイティブのプレイヤーには自動再生の制限も無い。
- **メニューもネイティブに描く**: ほかのカラム・タブバー・スワイプバーを含む画面全体で、外の操作を下に届けず、端末の戻る操作で閉じることを 1 か所で満たせる。
- **指の記録を要求の条件にする**: ページのスクリプトだけでは画面を覆えないようにする。受け付けた要求は表示時にも同じ押下かを確かめる。
- **設定を OFF にした後に開いたままのポップアップ**: ポップアップには既存の動画の長押しメニュー（`video_long_press_menu.js`）が無く、起動スクリプトも作り直されないため、OFF の後も拡大表示のスクリプトが長押しを横取りし、Rust が `Ok(None)` で何も出さない。戻す先の既存メニューが無く、カラムと違って再読み込みもされない。新しい JNI を足さないと直せないため、制約として残す（次にポップアップを開いたときから反映される）。
- **Tauri コマンドを増やさない**: JNI（`AppBridge.onMediaPreviewRequest` と `MainActivity.showMediaLayer`）だけなので ACL の変更は無い。`showMediaLayer` は `proguard-rules.pro` の keep ルールが必要。

### 実測した事実（2026-12-06、実装前の調査）

Pixel_9 エミュレータ（Android 16、WebView Chrome 153）、411dp 縦・1 列で、`adb shell input swipe x y x y 900` の長押しを送った。時刻は `touchstart` からのおおよその ms。

| 対象（カラムのぼかし）                                   | ページに起きたイベント                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 画像、再生前の動画のサムネイル（無効）                   | `touchstart` → `dragstart`・`pointercancel`（約 540）→ `contextmenu`（約 555）→ `touchend`                              |
| 再生前の動画の中央の再生ボタン、GIF のサムネイル（無効） | `touchstart` → `contextmenu`（約 540）→ `touchend`                                                                      |
| 再生部品（停止中の GIF、全画面ビューアの動画）           | `touchstart` → `contextmenu`（約 540〜550。既存メニューが打ち消す）→ `touchend`                                         |
| ぼかし中の画像                                           | `touchstart` → `dragstart`・`pointercancel` → `contextmenu` → `touchcancel`（約 580）。指を離しても `touchend` は来ない |
| ぼかし中の再生前の動画                                   | `touchstart` → `contextmenu` → `touchend`                                                                               |

- 長押しが成立した後は、指を離しても `click` は出ない。短いタップは `touchstart` → `touchend` → `mousedown` → `mouseup` → `click`。
- 速いスワイプの直後に同じ位置を押すと（慣性スクロールを止める操作）、`scroll`（約 111）→ `touchstart`（約 126）→ `scrollend`（約 130）の後は、指を離すまで `contextmenu` も `click` も出ない。速いスワイプでは `pointercancel` の後も `touchmove` が届き続ける。
- DOM（X の実画面。PC と共通の判定・抽出のコードを読み込んで実行し、変更なしで動くことを確認した）:
  - タイムラインの再生前の動画に、`previewInterstitial` が `tweetPhoto` に包まれない形がある（`<video>` / `videoComponent` なし）。mp4 は fiber から取れた。
  - GIF のサムネイルは `tweetPhoto` の内側の `previewInterstitial` で、mp4 を取れた。
  - ライブ配信のカードは、再生ボタンがあると動画の判定になり mp4 が取れない（HLS のみ）。再生ボタンが無いと画像の判定になる。
  - 1 列で再生前の動画をタップすると `/status/<id>/mediaViewer` へ遷移し、`swipe-to-dismiss` は無く `[data-testid="vss-scroll-view"]` の内側に `videoComponent` がある。`/photo/1` と `/video/1` は `swipe-to-dismiss` の内側。

### 未確認

実装した重ね表示と配線は、このノートを書いた時点で端末・エミュレータで動かしていない（確認したのは jsdom・Rust・JVM のテストと、デバッグ APK のビルドまで）。

- 合成した `ACTION_CANCEL` がページに `touchcancel` として届き、残りの指の操作で下がスクロールしないこと
- `onResume` で送る保留の通知がカラムで実行され、動画の再開と持ち越しの解除が起きること
- `VideoView` の映像は、エミュレータ（Android 16、x86_64）で動画（`amplify_video`）が黒いままにならず映像と音が出ることを確認した（2026-12-06）。描画開始の通知は未確認。
- **GIF（`tweet_video` の mp4）は、同じエミュレータで再生できなかった**。`GenericSource: source has no track!` / `MediaPlayer Error (1,-2147483648)`。同じ URL はホストから 200 の `video/mp4` で取得でき、mp4 の構造も通常（`avc1` Main、level 2.1）だった。エミュレータの MediaPlayer 固有か実機でも起きるかは未確認。再生できない場合は、仕様どおりサムネイルと「再生できません」を出す（動画の拡大表示は再生できる）
- GIF の無音、X の再生部品が再生中の動画の長押し
- メニュー表示中の画面の端からの戻るジェスチャー
- 2 本指（`adb shell input` では送れない）、複数カラム表示とポップアップ内の長押し、端末の「長押しの時間」を変えた場合
- 閲覧の警告で隠れたメディア、外部プレイヤー（YouTube など）のカード（再生ボタンがあり mp4 が取れなければ「再生できません」になる）、小さいリンクカード、リポストのみの動画
- Cookie を付けない読み込みで、鍵アカウントのメディアが表示できること
- リリースビルド（R8）で `showMediaLayer` が呼べること
- 正常な長押しが表示時の確認（受け付けから 1500ms、slop、同じ押下）で弾かれないこと。システムの touch slop（通常 8dp）は仕様の 10px より小さいが、システムの長押しも同じ slop を超えると成立しない
- `android-allow-cross-domain-redirect` をその端末の `MediaPlayer` が解釈すること、X の mp4 が通常どおり再生できること
- 画像の上限（16MiB・12M 画素）で通常の画像が弾かれないこと

### 落とし穴（変更するときに守ること）

- `restoreOverlayOrder` の最後は拡大表示にする。重ねる View を増やしたら、その前に足す。
- カラム / ポップアップの `OnTouchListener` が `true` を返すのは、取り消した操作の残り（`cancelledGestures`）だけ。
- WebView を外す・隠す経路を足したら後始末を呼ぶ。外す経路とポップアップは `forgetMediaSource`（重ね表示も閉じるが通知は送らない）。カラムの非表示（`hideColumnWebView`）は WebView が残るので `sourceHidden`（閉じて `onClosed` を送る）を、`wv.onPause()` の前に呼ぶ。
- 要求元のページが残る閉じ方を足すときは、`onClosed` か `onPopupSelected` を必ず送る。送らないと動画の一時停止と自動更新の持ち越しが残る。
- inject では、指を離したことを `touchend` と `touchcancel` の両方で扱う（pointer 系は長押しの成立前に取り消される）。独自の長押しタイマーと `click` の打ち消しは足さない（`blur_image.ts` の打ち消しと二重になる）。
- 拡大表示の中のサムネイルの `ImageView` は `VideoView` より後に追加する（SurfaceView の上に描くため）。
- `org.json` の `optString` は JSON の null を文字列 `"null"` にし、数値やオブジェクトも文字列にする。拡大表示のブリッジは `opt("payload") as? String` で文字列だけを通す。`isNull` を先に見る。
- `addWebMessageListener` の `message.data` は文字列以外のメッセージで例外を投げうる。拡大表示のブリッジは `readMediaPreviewMessage` で包む（他のブリッジは対象外）。
- `MediaGestureGate` は Activity の初期化後でないと `ViewConfiguration` を作れないため、`MediaLayerHost` では `by lazy`。`MainActivity.onDestroy` は `MediaLayerHost.destroyIfCreated()`（`mediaLayerHolder.isInitialized()` を確かめてから `destroy()`）を呼ぶ（作っていなければ作らない）。
- URL の許可条件は Rust（`preview_media/url.rs`）と Kotlin（`MediaLayerUrls.kt`）の両方にある。`MediaPlayer` が内部で追うリダイレクトは、別のドメインへのものだけヘッダで拒否している（同じドメイン内は追う。検証するのは最初の URL）。
- ログに要求の内容と URL を出さない。
- JS 名 `__mcxMediaPreviewBridge` は `MediaLayerHost.kt`（`MEDIA_PREVIEW_BRIDGE_JS_NAME`）・inject・`types.d.ts` で一致させる。

## 指で操作したカラムを選択中にする

複数カラム表示中は、指で操作したカラムをそのまま選択中カラムにする（タブバーの選択表示・戻る操作の対象・スワイプやダブルタップの起点が追従する）。表示中のカラムの組は変えない。

Tauri コマンドは増えないので ACL の変更はなく、Rust から呼ぶ `MainActivity` のメソッドも増えないので ProGuard keep ルールの変更も不要（`AppBridge` の `external fun` は native メソッドの keep ルールで保護される）。通知は event `mobile-column-touched`（payload はカラム ID）で TS に渡り、`useMobileColumns` が検証して `setActiveColumn(id, { keepWindow: true })` を呼ぶ。

- **リスナーは `false` を返す**。`true` を返すとスクロール・タップ・長押しが WebView に届かなくなる。例外は、拡大表示の重ね表示を出すときに取り消した操作の残りだけ（次に指を置くまで `true`。「メディアの拡大表示（長押し）」）。
- **Kotlin はタッチ時に `activeColumnWebViewId` を書き換えない**。選択中カラムの正は React で、React はダイアログ表示中・非表示カラム・削除済みカラムの通知を無視する。Kotlin 側で先に書き換えると、無視された場合に戻る操作の対象などがずれる。切り替わった場合は `setActiveColumn` がアクティブを最後に `showColumnWebView` するので、そこで更新される。
- **画面の左右端（システムのジェスチャー領域。`WindowInsetsCompat.Type.systemGestures()` の left / right）で始まった操作は、指を離した時点（ACTION_UP）で通知する**。端からの操作は端末の戻るジェスチャーになりうる。指を置いた時点で切り替えると、戻る操作の対象が直前に触れた端のカラムに変わってしまう。戻るジェスチャーとして扱われた操作は ACTION_CANCEL になるので通知しない。端以外は指を置いた時点（ACTION_DOWN）で通知する。
- **2 本目の指は判定に使わない**。2 本目の指は別の View に ACTION_DOWN として届くため、`ColumnTouchResolver`（全カラムで 1 インスタンス）が操作中のカラム（owner）を保持し、離すか取り消されるまで他のカラムを無視する。カラム削除時は `forget` で状態を捨てる。
- **配置し直しは `keepWindow: "sameCount"`**。指で右側のカラムを選んだ後に、アクティブ位置を基準に配置し直すと表示中のカラムの組がずれる。そのためリサイズ・ダイアログを閉じる・UI 倍率変更で通る `recalculateAllBounds` の mobile 分岐は、表示列数が変わらない限り現在の組を保つ（列数が変わる場合は従来どおりアクティブ基準）。
- 起動時・全再構築（`restoreMobileColumns`）の途中で通知が来た場合は、その選択で配置し直す（元の対象で上書きしない）。残りのカラムの作成は続ける。カラムは「画面に表示されるカラム → 残りをタブの並び順」で 1 秒間隔に作るため、まだ作っていないカラムへ切り替えたら（`setActiveColumn` 内で）そのカラムを順番を待たずに先に作る（`createMobileColumnCreator` の `ensureCreated`。二重には作らない）。スワイプバーの同期は表示カラムを作り終えた時点（`visibleColumnsReady`）で始め、更新確認・更新内容の表示・H.264 案内はカラムの作成を待たずに設定の読み込み後に始める（作成途中にダイアログが開いても、作成側が画面外に作るので裏に隠れない）。

## WebView レンダラーの異常終了

カラム（x.com）を描画するレンダラープロセスが OOM やシステムの強制終了で死ぬと、以前はアプリごと終了していた（`Render process (<pid>)'s crash wasn't handled by all associated webviews, triggering application crash.` で SIGABRT）。`WebViewClient.onRenderProcessGone` の既定は false で、落ちたレンダラーを使う WebView のうち 1 つでも true を返さないとアプリが終了するため。

### プロセス構成の実測

Pixel_9 エミュレータ（Android 16 / x86_64、WebView 157）で、レンダラーは 2 本だった。メイン UI 専用と、全カラム・投稿画面で共有するもの。そのためカラム側が死んでもメイン UI の JS は生きており、カラムの作り直しを指示できる。アカウントが複数のときの分かれ方は未確認。メイン UI とカラムがレンダラーを共有する環境（Profile API 非対応端末、プロファイルの適用に失敗した場合）は推論で、実機未確認。

### 規則

- **すべての `WebViewClient` は `onRenderProcessGone` を実装し、必ず true を返す**（`ExternalLinkWebViewClient`・`onCreateWindow` の補助クライアント・`AddAccount.kt` の無名クライアント）。`didCrash()` で戻り値を分けない（システムによる強制終了でも落とさないため）。後始末は try/catch で囲み、例外を外へ出さない。契約テスト `RenderProcessGoneContractTest` が、生成コードを除く全 `*.kt` の WebViewClient 宣言ごとに、override があり、`return false` が無く `return true` で終わることを検査する。WebViewClient を新設したら必ず実装すること。
- 落ちた WebView は使えないため、カラムは `columnWebViews` から外して破棄する（表に残すと `createColumnWebView` が「既に存在する」と判断して作り直さない）。ポップアップは閉じる（Rust へも通知）、投稿画面は破棄する（次に開くと再表示に失敗して新規作成になる。書きかけは失われる）、それ以外の補助 WebView は親から外して破棄する。死亡処理では `sourceHidden` を使わない（`evaluateJavascript` を呼ぶため）。
- **ログイン復帰の遅延リロード（`postDelayed`）は保持して、死亡時に `removeCallbacks` する**（破棄済みの WebView へ届かないように）。
- アカウント追加・再認証は、戻る操作のキャンセルと同じ終了処理（reauth は `reauth_cancelled`、追加は `finishWithResult(false)`）にして Rust 側の待機を終わらせる。既に破棄された古い画面や Activity の破棄・終了後の通知では終了処理をしない。

### 作り直しの経路

Tauri コマンドは増えず（ACL の変更なし）、Rust から呼ぶ `MainActivity` のメソッドも増えない（ProGuard keep ルールの変更不要）。既存の event `column-webview-crashed`（Linux と共通）で TS の `useColumnCrashRecovery` → `recreateColumnWebview` に渡す。JNI 関数は **`MAIN_ACTIVITY` のロックを取らない**（Rust がロックを持って UI スレッドを待つ経路と互いに待つため）。`TAURI_APP` は clone してロックを放してから emit する。

### 保留（バックグラウンドで落ちたとき）

破棄はすぐ行い、作り直しの要求は `ColumnRendererRecovery`（Android 非依存の純粋クラス）が前面に戻るまで保留する。`onPause` の先頭で背面扱いにし、`onResume` は `super.onResume()` の後（メイン画面の WebView の再開後）で前面扱いにして保留分を 1 回ずつ要求する。裏で全カラムを読み込み直すと、メモリ不足で再び落ちて自動復旧の上限を使い切るため。カラムの削除・作成時は `forget` で保留を捨てる。

### 失われた記録（TS 側）

Android ではクールダウン中の通知を捨てるとカラムが消えたままになるため、通知時に「WebView を失った」記録（`src/lib/lostColumnRegistry.ts`。Android のみ）を残す。

- `reloadColumnOrRecreate` は、記録があるカラムを eval ではなく作り直す（自動更新などの eval 経路は変えない）。構築署名（`isColumnBuildStale`）には混ぜない（無関係な設定適用で作り直されてしまうため）。
- 記録は `removeColumnWebview` の最初（invoke の前）と `createColumnWebview` の invoke の直前に消し、作成が失敗したら付け直す。**作成の成功時には消さない**（応答待ちの間に届いたクラッシュの記録を守るため）。
- 作り直し直後（5 秒以内）の再クラッシュは、Android のみクールダウンが明けた時点で 1 回だけ作り直す（予約は 1 カラムにつき 1 件。上限なら予約しない。予約の発火時に記録が無ければ何もしない。アプリが背面なら `visibilitychange` で前面に戻るまで待つ）。Linux はクールダウン中を従来どおり無視する。
- `useColumnCrashRecovery` は試行回数・最新の再作成関数・予約を ref に持ち、listen は 1 回だけ。モバイルの `recreateColumnWebview` は、作成の await 後に `getActiveColumnId()`（ref）とその時点の store で配置を判定する。

### 未対応・既知の制約

- メイン UI のレンダラーの死亡は、次節「メイン UI の描画プロセスの異常終了」で対応済み（wry の生成コードへの差し込み + 画面の作り直し）。
- 957MB に達したメモリ増大の原因は未特定で、この対応はレンダラーの死亡がアプリ全体の終了に広がるのを防ぐもの。
- `minSdk` は 24 で、`onRenderProcessGone` は API 26 以降で呼ばれる（24 / 25 の動作は変わらない。override に `@RequiresApi(O)`）。

### メイン UI の描画プロセスの異常終了

メイン UI（タブバーや設定画面。wry の WebView）の描画プロセスが落ちると、`RustWebViewClient`（wry が `generated/RustWebViewClient.kt` に生成）が `onRenderProcessGone` を実装していないため、アプリごと終了していた。落ちた WebView は使い直せず `reload` でも戻らない。wry の WebView を作り直す経路は Activity の作り直しだけなので、`recreate()` で復旧する。

**差し込みの仕組み**

- `generated/*.kt` は wry が生成するため直接編集しない。リポジトリ直下の `.cargo/config.toml` の `[env]` で `WRY_RUSTWEBVIEWCLIENT_CLASS_EXTENSION`（wry の class extension）を設定し、生成される `RustWebViewClient` に `onRenderProcessGone` を差し込む。シェルに同名の環境変数があっても負けないよう `force = true`。
- 差し込みは `MainActivity.onMainRendererGone(didCrash)` を 1 つ呼ぶだけで、try/catch で囲み、最後は必ず `return true`（例外が外へ出るとアプリが落ちる）。ロジックは非生成の `MainRendererRecovery` / `MainActivity` に置く。
- **差し込みを変えたら再生成した `generated/RustWebViewClient.kt` も一緒にコミットする**（`pnpm run tauri:android:build:debug --target x86_64`。`--` は付けない）。CI は cargo を通さず、コミット済みの生成物で Kotlin のテストを行うため。契約テスト `MainRendererInjectionContractTest` が、設定の中身が生成物に含まれること・`return false` が無く `return true` で終わること・try/catch があることを検査する。
- 生成物の差分は差し込み部分だけであること（wry を更新したときは、それ以外の差分が出うる）。

**復旧の流れ**（判定は Android 非依存の `MainRendererRecovery`。時計は注入）

- 前面: すぐ `recreate()`。メイン UI とカラムは新しい画面が作り直す。ポップアップと投稿画面は閉じる（書きかけは失われる。画面の作り直しの既存の動作）。
- 背面: 落ちた時点では作り直さず、前面に戻った `onResume` で 1 回だけ作り直す（背面でその場で作り直すと、カラムに X のエラー画面が出ることを試作で確認した）。`onResume` の作り直しの分岐は `columnRendererRecovery.onForeground()` より先に置き、通ったら `return` する（カラムの保留は新しいメイン UI が全カラムを作り直すので通知しない。契約テスト `MainRendererGoneActivityContractTest` が順序を検査する）。
- 30,000ms 以内に 4 回目が落ちたら作り直しをやめ、画面全体に案内と「閉じる」ボタンを出す（`showMainRendererGoneNotice`）。落ちた時刻の履歴は作り直しをまたいで残す必要があるため、`MainRendererGoneHistory`（プロセス内の object）に持つ。経過がちょうど 30,000ms の回は数える。背面で待った回も、落ちた時点で数える。
- 案内は `onDestroy` と同じ範囲（カラム、ポップアップ、投稿画面、補助 WebView、拡大表示、スワイプ領域、落ちたメイン UI）を閉じて破棄してから、ネイティブの View で出す。配色は端末のダーク設定に従う（アプリのテーマには従わない）。文言は `res/values{,-ja}/strings.xml`（端末の言語）。「閉じる」と戻る操作は `finishAndRemoveTask()`（戻る操作は既存の処理より先に判定する。メイン UI が無いと既存の処理はアプリを背面に回すだけのため）。案内が出ている間に画面が作り直された場合（文字サイズの変更など）は通常の画面に戻る（すぐ落ちれば再び案内が出る）。

**既知の制約**

- アカウント追加・再認証の途中でメイン UI が落ちると、ログインに成功しても追加の結果は失われ、やり直しになる（結果を受け取って保存するのはメイン UI。ログイン用のデータフォルダが残りうる）。バックアップの書き出し・読み込みのファイル選択の途中で落ちた場合も、結果は失われる。
- 作り直しのたびに Tauri の `AppPlugin` 由来の「破棄済みの WebView への呼び出し」の警告が出る（既知。下の「画面（Activity）の破棄」参照）。
- 描画プロセスの異常終了の後に文字サイズを変えると WebView と Activity が 1 つずつ多く残る件は原因未調査。

**開発環境の注意**: `.claude/worktrees` の下の作業ツリーは、親のチェックアウトの `.cargo/config.toml` も読む。この修正を含まない古いブランチの作業ツリーでは、差し込み先の関数（`MainActivity.onMainRendererGone`）が無くて Android のビルドが失敗する。

### 新しいウィンドウ用の補助 WebView の破棄

`target="_blank"` / `window.open` のたびに、リンクの行き先を知るための画面に出ない補助 WebView が作られる（`ExternalLinkWebChromeClient.onCreateWindow`）。以前は `destroy()` を呼ばず残っていた。`PopupHelperSlot`（Android 非依存。UI スレッド専用。`WebViewFactory.popupHelperSlot`）が **補助 WebView を 1 つだけ覚え**、次の経路で破棄する。

- 作成時: `replace(helper)`（transport へ渡す前）。前のものが残っていれば破棄する（行き先が届かなかった場合の備え。時間では打ち切らない。遅れて行き先が決まるページを壊さないため）。
- 行き先を受け取ったとき（補助クライアントの `shouldOverrideUrlLoading`）: 既存の遷移処理（x.com は元の画面で開き、外部は既定のブラウザ）の後に `finish(helperView)`。覚えているものと同じときだけ破棄し、入れ替わり済みの前のものや 2 回目以降は何もしない。
- 描画プロセスの異常終了: `handleRendererGone` の「どれでもない WebView」の分岐で `forget(view)` してから既存の破棄をする（覚えている参照を消すだけ）。
- **破棄は `Handler(Looper.getMainLooper()).post` で次の処理に回す**。コールバックの途中で破棄しないため。`helper.post` は使わない（画面に付いていない View の `post` は実行されない）。`runOnUiThread` も使わない（UI スレッドでは即時実行になる）。契約テスト `PopupHelperContractTest` が呼び出し位置を検査する。

既知の制約: 覚えるのは 1 つだけなので、前のリンクの行き先が届く前に次のウィンドウを開くと、前のリンクは開かれない。新しいウィンドウは操作 1 回につき 1 つ（操作によらないものは拒否）で、行き先は通常すぐ届くため許容する。画面（Activity）の破棄時の片付けは別件。

### 画面（Activity）の破棄で WebView を残さない

文字サイズの変更などで `MainActivity` が作り直されると、以前は古い画面のカラム・ポップアップ・退避中の投稿画面・補助 WebView・メイン UI の WebView が `destroy()` されずに残り続けた（wry は WebView の `destroy()` を呼ばない。構成の変更による作り直しでは古い WebView への参照も次の作成まで持つ）。実測（GC 後、4 カラム、文字サイズを 4 回切り替え）では WebViews が 5 → 25、Activities が 1 → 5、PSS が 199MB → 250MB まで増えた。

- 破棄の本体は `MainActivity.onDestroy`。構成の変更かどうかでは分けない（`isChangingConfigurations` を使わない。契約テスト `ActivityTeardownContractTest` が検査する）。全体を try で囲み、`super.onDestroy()` は finally で必ず呼ぶ。破棄は同期的に行い、post しない。
- 順序: ①拡大表示（`mediaLayer`、初期化済みのときだけ）→ ②未解決のファイル選択を null で解決 → ③各管理表（`columnWebViews` / `popupWebViews` / `persistentComposeWebView` / `mainWebView` / `activeColumnWebViewId`）から対象を写し取って**表を先に空にする**（途中で例外が出ても表に残さない）→ ④補助 WebView（`PopupHelperSlot.clear()`。覚えているものをその場で破棄。次の処理に回した分は slot から外れているので二重破棄にならない）→ ⑤`WebViewTeardown` でカラム → ポップアップ → 退避中の投稿画面 → メイン UI（最後）の順に、親から外して破棄。
- `WebViewTeardown`（Android 非依存、単体テストあり）は対象ごとに before → 外す → 破棄 → after を個別の try で囲む。同じ参照は 1 回だけ。カラムの before は `ColumnTouchResolver` / メディア要求元 / `MediaPopupFlagSync` の解除（ScriptHandler の解除は destroy より前）。ポップアップの after は `AppBridge.onPopupClosed(id)`（破棄に失敗しても 1 回伝える。公式設定のポップアップの追跡を残さないため）。退避中の投稿画面は伝えない（既存の破棄と同じ）。
- 外すときは `contentRoot` ではなく `view.parent` から外す（`contentRoot` は新しい画面を指しうる）。
- `ColumnRendererRecovery` の保留分は捨ててよい（新しい画面のメイン UI が全カラムを作り直す）。開いていたポップアップと投稿画面は閉じ、書きかけの内容は失われる（仕様）。
- **破棄済みの画面に届いた要求（`isDestroyed`）**: 作り直しの途中に Rust から古い画面へ届いた作成の要求は、破棄の後に実行されると誰も破棄しない WebView を作る（ウィンドウを引き継ぐ作り直しでは新しい画面の上に重なりうる）。そのため WebView を作る・表示する入口は何もしない: `createColumnWebView` / `createPopupWebView`（呼ぶ前と UI スレッドの処理の中の両方）、`onCreateWindow`（false）、`reshowPopupWebView`（false）、`showMediaLayer`、`showColumnWebView`、`setSwipeBarOverlay`。契約テストが「`WebView(this` / `newConfiguredWebView(` / `contentRoot.addView(` を含む関数は、それより前に `isDestroyed` を確認する」ことを検査する。`isDestroyed` は `onDestroy` の中で既に true。
- **確認を付けない入口**: `removeColumnWebView` / `removePopupWebView` / `hidePopupWebView` / `closeTopPopupWebView`（付けると、破棄の処理が何もしなくなる）、`launchAddAccount` / `launchReauthAccount`（何もしないと Rust が結果を待ち続ける）、`startBackupExport` / `startBackupImport`（破棄済みの画面に届いた場合の扱いは別件で調べる。今回は触らない）。契約テストが「付けない」ことも検査する。
- `AddAccount` にも `onDestroy` を足し、`webViewRef` を取り出して null にしてから親から外して破棄する（`WebViewTeardown` を使う）。結果を書かないまま終了させられたとき（`isFinishing`）だけ、取り消しのセンチネルを書く（「アカウント追加（別 Activity 方式）」参照）。描画プロセスの死亡処理と同じ参照を見るので二重破棄にならない。
- **許容する残留**: Tauri とプラグイン（通知など）が、最初の Activity と、その破棄済みのメイン UI の WebView オブジェクトを持ち続ける（外部ライブラリ。増え続けはしない）。そのため GC 後の Activities は 2、WebViews は「カラム数 + 2」まで許容し、2 回目以降の作り直しで増えないことを確認する。
- **既知の警告（Tauri 由来。動作への影響なし）**: 作り直すたびに logcat へ `W cr_AwContents: Application attempted to call on a destroyed WebView` が 1 回出る。Tauri の `AppPlugin`（`tauri` クレート同梱の `mobile/android/.../AppPlugin.kt`）は、最初の `onWebViewCreated` で受け取ったメイン UI の WebView を `private var webView` に持ち続け（`PluginManager` は読み込み済みのプラグインを読み込み直さない）、新しい画面の `RustWebViewClient.doUpdateVisitedHistory` → `TauriActivity.onWebViewHistoryChanged` → `PluginManager` → `AppPlugin.updateCallback` で、破棄済みの古い WebView の `canGoBack()` を呼ぶ。修正前は古い WebView を破棄していなかったので出なかった。`updateCallback` が切り替えるのは古い画面に登録された戻る操作のコールバックだけで、アプリの戻る操作は `MainActivity` が自前で処理しているため影響しない。破棄の前に WebView のコールバックを外しても消えないことを実測で確かめた。アプリ側で消すには、履歴更新の通知を止める（Tauri の全プラグインへの通知が止まる）か、リフレクションで `AppPlugin` の private なフィールドを書き換える（Tauri の更新で壊れうる）しかないため、どちらも採らない。
- **`configChanges` に `fontScale` を足して作り直しを避ける方法は採らない**。実測で、表示中のメイン UI とカラムの文字サイズが追従しなくなり、新しく作った WebView とだけ大きさが食い違った。作り直しによって端末の設定に追従する現在の挙動を保つ。
- 別件（今回は含めない）: 文字サイズを変えた後にアプリ UI の文字が二重に拡大されて見える件（`html` の指定 20.8px に対し計算値 27.04px）。

### 再現・検証方法

カラム WebView に `Page.crash` を送って再現する（手順: `.claude/skills/autonomous-manual-test/procedures.md`）。表示中・非表示のカラム、バックグラウンド中、連続クラッシュ（上限で止まったカラムを再読み込みで戻せること）を確認すること。

## メイン UI の文字サイズ（textZoom の固定）

`MainActivity.onWebViewCreate` で、メイン UI の WebView だけ `settings.textZoom` を 100% に固定し、端末の文字サイズ（`Configuration.fontScale`）を document-start スクリプトで `window.__mcxDeviceFontScale` として渡す（`MainUiFontScale.kt`）。固定しないと端末の倍率が WebView の文字拡大と `html` の font-size で二重に掛かる。`DOCUMENT_START_SCRIPT` 非対応の WebView では固定も受け渡しも行わない（片方だけにしない）。カラム・ポップアップ・投稿画面・アカウント追加の WebView は変えない。倍率の決定ルールは `ui-scale-notes.md` を参照。`onWebViewCreate` のシグネチャは変わらないので ProGuard keep ルールの変更は不要。

## デバッグビルドでは検出できない不具合

- デバッグビルドは R8（難読化・最適化）が無効なため、ProGuard keep ルール漏れなどの不具合はリリースビルドでしか再現しない。Android 実機確認が必要なタスク（JNI 呼び出し・ProGuard 絡みの変更）は、必ずリリースビルドで最終確認すること。
- Android の署名鍵（アップロード用キーストア）は既存のものを変更禁止。鍵が変わると署名不一致で自己更新に失敗する。
- APK の出力パスは Tauri / AGP のバージョンで階層が変わるため、CI では固定パスではなく検索により動的に解決している。
