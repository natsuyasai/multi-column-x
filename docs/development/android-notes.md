# Android 開発ノート

Android 対応（アカウント追加、モバイルタブバー、APK 自己更新、Cookie 共有、メディアの拡大表示など）に関する実装時の設計判断・落とし穴を記録する。

## 対象ファイル

- `src-tauri/gen/android/` 配下（app モジュール全体） — 単体テスト実行方法
- `src-tauri/gen/android/app/src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt` / `src-tauri/gen/android/app/proguard-rules.pro` — ProGuard keep ルール同期
- `src-tauri/gen/android/app/src/main/java/com/natsuyasai/multicolumnx/MainActivity.kt` / `MainPageBack.kt` — 端末の戻る操作
- `src-tauri/gen/android/app/src/main/java/com/natsuyasai/multicolumnx/backup/BackupFileSelector.kt` / `backup/MultiColumnXBackupAgent.kt` — 端末引き継ぎ（Auto Backup）対応
- `bridge/MediaPopupBridge.kt` / `media/MediaPopupFlagSync.kt` / `media/MediaLayerHost.kt` / `column/ColumnWebViewManager.kt` / `MainActivity.kt`、`src-tauri/src/android_bridge.rs`、`src-tauri/src/commands/webview/popup.rs`、`src/services/mediaPopup.ts`、`src-tauri/src/inject/_src/image_popup.ts` / `video_long_press_menu.ts` — メディアのポップアップ（複数カラム表示時）
- `column/ColumnTouchResolver.kt` / `column/ColumnWebViewManager.kt` / `AppBridge.kt`、`src-tauri/src/android_bridge.rs`、`src/hooks/useMobileColumns.ts` / `src/hooks/useMobileColumnNativeEvents.ts`（ネイティブ通知の購読） — 指で操作したカラムを選択中にする
- `bridge/MediaPreviewBridge.kt` / `media/MediaGestureGate.kt` / `media/MediaLayer*.kt` / `media/MediaMenu.kt` / `media/MediaPreviewLoad.kt` / `media/MediaImageLoader.kt` / `media/MenuDismissDetector.kt` / `media/LayerTapDetector.kt` / `media/ScreenShape.kt` / `media/MediaLayerHost.kt` / `MainActivity.kt` / `AppBridge.kt`、`src-tauri/src/android_bridge.rs`、`src-tauri/src/commands/media_layer.rs` / `preview_media/`、`src-tauri/src/inject/_src/media_preview_touch*.ts` — メディアの拡大表示（長押し）

## Kotlin のパッケージ構成

- Kotlin は機能単位のサブパッケージ（`account` / `backup` / `bridge` / `column` / `media` / `popup` / `swipe` / `update` / `util` / `videodownload` / `web`）に置く。構成は `project-structure.md` を参照。新規ファイルは該当機能のパッケージへ。
- `MainActivity` / `AppBridge` はルートパッケージ固定。マニフェスト（`.MainActivity`）・ProGuard の keep・adb の起動手順・Rust の JNI 関数名（`Java_com_natsuyasai_multicolumnx_AppBridge_*`）に結び付いているため動かさない。`generated/` も package はルートのまま。
- マニフェストのクラス参照（`.account.AddAccount` / `.videodownload.VideoDownloadForegroundService` / `.backup.MultiColumnXBackupAgent`）と ProGuard の keep ルールのクラス名はパッケージ付きで書く。keep 対象が実在しなくても R8 はエラーにせず難読化してしまうため、`ProguardRulesContractTest` が `proguard-rules.pro` の keep 対象クラスの実在を検査する。

## MainActivity の役割と機能別クラス

`MainActivity` は **ライフサイクル（`onCreate` / `onPause` / `onResume` / `onDestroy` / `onConfigurationChanged`）・端末の戻る操作・メイン画面の描画プロセス復旧・Rust から呼ばれる窓口** に絞っている。機能ごとの処理は次のクラスに切り出し、`MainActivity` のプロパティ初期化子で生成して委譲する。

| 機能                                                                                 | クラス（パッケージ）                                                                                            |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| カラム WebView の作成・表示・破棄・指の観測・描画プロセス異常終了の復旧              | `ColumnWebViewManager`（`column`）                                                                              |
| ポップアップのスタック・常駐コンポーズの退避と再表示                                 | `PopupWebViewManager`（`popup`）                                                                                |
| 拡大表示の重ね表示・指の記録・複数カラム表示フラグ                                   | `MediaLayerHost`（`media`）                                                                                     |
| WebView の生成・URL ロード・Cookie 設定・外部リンク / 新しいウィンドウ・ファイル選択 | `WebViewFactory` / `ExternalLinkWebViewClient` / `ExternalLinkWebChromeClient` / `FileChooserLauncher`（`web`） |
| スワイプバーのオーバーレイ                                                           | `SwipeBarController`（`swipe`）                                                                                 |
| バックアップの SAF ダイアログ・X ユーザー ID の検出                                  | `BackupLaunchers`（`backup`） / `XUserIdDetector`（`account`）                                                  |
| 動画ダウンロードの SAF 保存・Foreground Service・失敗通知                            | `VideoDownloadController`（`videodownload`）                                                                    |
| APK の自己更新                                                                       | `ApkInstaller`（`update`）                                                                                      |

- **Rust から名前指定で呼ばれるメソッドは、`MainActivity` に同じシグネチャで残し、本体を各クラスへ委譲する**（ProGuard の keep が `MainActivity` のメンバーを名前で指定しているため。「Android ProGuard keep ルールの同期」参照）。メソッドの本体を移すときも、`MainActivity` 側の名前・引数・戻り値・`public` は変えない。
- 新クラスは Activity 丸ごとではなく、必要な依存（`Context` / `() -> FrameLayout` / `UiThread` / 他クラス / コールバック）をコンストラクタで受け取る。`contentRoot` や `contentResolver` は Activity の初期化前（プロパティ初期化子の時点）には使えないため、ラムダか呼び出し時に参照する。
- `registerForActivityResult` は Activity の生成完了前に呼ぶ必要があるため、ランチャーを持つクラス（`VideoDownloadController` / `FileChooserLauncher` / `BackupLaunchers`）は `MainActivity` のプロパティ初期化子で生成する（登録順はこの順で固定）。
- View の重なり順（`restoreOverlayOrder`）と描画プロセス異常終了の振り分け（`handleRendererGone`）は複数クラスにまたがるため `MainActivity` に残し、各クラスへはコールバックで渡す。
- 契約テスト（`ActivityTeardownContractTest` など）はソース文字列を読むため、処理を移したら読むファイルの一覧（`creatorFiles` など）も追従させる。

## Android の単体テスト実行

app モジュールの variant は universal フレーバー付きのため、`./gradlew.bat testDebugUnitTest` では **app のテストは実行されない**。`cd src-tauri/gen/android && ./gradlew.bat :app:testUniversalDebugUnitTest` を使うこと。

### 新しい git worktree での生成ファイル

gitignore 対象の Android 生成ファイル（`src-tauri/gen/android/tauri.settings.gradle`、`src-tauri/gen/android/app/tauri.build.gradle.kts`、`src-tauri/gen/android/app/tauri.properties`）は新しい git worktree には存在せず、`pnpm format` の Kotlin 部や Android 単体テストが失敗する。元のリポジトリから同じパスへコピーすること。

## プロジェクトと CARGO_HOME は同じドライブに置く

- 症状: Windows でプロジェクトと `CARGO_HOME`（既定は `$env:USERPROFILE\.cargo`）のドライブが違うと、Android ビルドの Kotlin コンパイルで `this and base files have different roots` が出る（`Daemon compilation failed` / `Could not close incremental caches` を伴う）。Kotlin 2.3.10 はフォールバックでビルドが成功するが、2.3.20 以降（現在の版を含む）はビルドが失敗する。
- 原因: Tauri とプラグインの Android モジュールは cargo registry 内のソースを直接コンパイルする（参照先は生成物の `tauri.settings.gradle`）。Kotlin の増分コンパイルはソースとプロジェクトの相対パスを使うため、ドライブが違うと計算できない。
- 対処: `CARGO_HOME` をプロジェクトと同じドライブへ移す。`RUSTUP_HOME`（ツールチェーン）は移さなくてよい。

### CARGO_HOME の移行手順（Windows / PowerShell）

以下は移行先を `D:\.cargo` とする例。ビルド中のプロセス、エディタ、Android Studio を終了してから行う（Gradle デーモンは `src-tauri\gen\android` で `.\gradlew.bat --stop`）。

1. 既存のフォルダをコピーする（元は残す）。終了コードは 8 未満なら成功。

   ```powershell
   robocopy "$env:USERPROFILE\.cargo" D:\.cargo /E
   ```

   `bin` の `cargo.exe` などは `rustup.exe` へのシンボリックリンクになっていることがある。この `robocopy`（`/SL` なし）はリンクをリンク先の内容の実ファイルとしてコピーする。rustup のプロキシは実ファイルのコピーでも動作する。

2. PATH の `.cargo\bin` を差し替える。ユーザー PATH とシステム PATH の両方に入っている場合は両方を直す（システム PATH が先に検索される）。次はレジストリの値の型と `%...%` 表記を保って置き換える。

   ```powershell
   # ユーザー PATH
   $envKey = 'HKCU:\Environment'
   $key = Get-Item $envKey
   $path = $key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
   foreach ($old in "$env:USERPROFILE\.cargo\bin", '%USERPROFILE%\.cargo\bin') {
     $path = $path -replace [regex]::Escape($old), 'D:\.cargo\bin'
   }
   Set-ItemProperty $envKey -Name Path -Value $path -Type $key.GetValueKind('Path')
   ```

   システム PATH は、管理者として開いた PowerShell で `$envKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'` に変えて同じ内容を実行する。

3. ユーザー環境変数 `CARGO_HOME` を設定する。

   ```powershell
   [Environment]::SetEnvironmentVariable('CARGO_HOME', 'D:\.cargo', 'User')
   ```

4. サインアウトしてサインインし直す（起動済みのアプリとそこから開くシェルは古い環境変数のままになる）。

5. 旧フォルダの名前を変えてから、新しいシェルで確認する。名前を変えておくと、旧パスへの依存が残っていれば失敗して気付ける。

   ```powershell
   Rename-Item "$env:USERPROFILE\.cargo" .cargo.old
   $env:CARGO_HOME            # D:\.cargo
   (Get-Command cargo).Source # D:\.cargo\bin\cargo.exe
   cargo -V

   # リポジトリのルートで、旧パスを含むビルド生成物を消してから Android ビルド
   cargo clean --manifest-path src-tauri/Cargo.toml
   Remove-Item -Recurse -Force src-tauri\gen\android\app\build, src-tauri\gen\android\.kotlin -ErrorAction SilentlyContinue
   pnpm tauri:android:build:debug
   Get-Content src-tauri\gen\android\tauri.settings.gradle # すべて D:\.cargo を指すこと
   ```

   `tauri.settings.gradle` は git worktree ごとに生成されるため、他の worktree も再ビルドする（またはコピーし直す）まで旧パスを参照する。

6. 問題がなければ旧フォルダを削除する。PATH 以外に旧パスを直接書いている設定（エディタやフックなど）があれば、先に直す。

   ```powershell
   Remove-Item -Recurse -Force "$env:USERPROFILE\.cargo.old"
   ```

## Kotlin の版

Kotlin（`build.gradle.kts` の `kotlin-gradle-plugin`）は 2.3.21。AGP 8.13.2 のまま 2.5.0 にしない理由は次のとおり。

- 同梱の lint が 2.5.0 のメタデータを読めず、release ビルドの lintVital で `Module was compiled with an incompatible version of Kotlin` が出る（ビルドは止まらない）。
- 同梱の R8 8.13.19 は、[Android の対応表](https://developer.android.com/build/kotlin-support)（2026-12 確認）で 2.5.0 への対応を確認できない。
- 2.5.0 では `org.jetbrains.kotlin.android` の非推奨警告が出る。lint のエラーを `android.experimental.lint.version` で解消すると experimental の警告も増える。

Kotlin の版を上げるときは、release ビルドのログに上記の lint エラーが無いことと、対応表を確認する。

## Android ProGuard keep ルールの同期

`android_bridge.rs` が `env.call_method()` で文字列指定して呼び出す `MainActivity` のメソッドは、リリースビルドで R8 に難読化されると `NoSuchMethodException` が発生して WebView が作成されない。

**`MainActivity.kt` のメソッドシグネチャを変更したら、必ず `src-tauri/gen/android/app/proguard-rules.pro` も同時に更新すること。**

対象操作と対応ルール:

- メソッドを追加 → `-keepclassmembers` に同じシグネチャのエントリを追加
- 引数を追加・削除 → keep ルールの型リストを新シグネチャに合わせて更新
- メソッドを削除 → keep ルールからそのエントリを削除

デバッグビルドでは R8 が無効なため症状が出ず、リリースビルドで初めてクラッシュする。変更後はリリースビルドで動作確認すること。

## 端末の戻る操作（メイン画面への問い合わせ）

`MainActivity.handleOnBackPressed` の処理順は、①拡大表示か長押しメニューが出ていれば閉じる（「メディアの拡大表示（長押し）」） → ②ポップアップが開いていれば最前面を閉じる → ③メイン WebView に `window.__mcxHandleBack()` を `evaluateJavascript` で問い合わせ、画面側（開いているダイアログ・ポップオーバー・アプリ設定の詳細画面など。`ModalDialog` がマウント中は共通で登録する）が処理したら終了 → ④アクティブカラムの履歴を戻る → ⑤バックグラウンドへ（`moveTaskToBack`）。

- メイン WebView の参照は、自動生成ファイル `WryActivity.kt`（編集不可）を触らず、`MainActivity` の `onWebViewCreate` オーバーライドで受け取っている。ProGuard の keep ルールの変更は不要（Rust から文字列指定で呼ぶメソッドではないため）。
- 判定ロジックは `MainPageBack.kt`（純粋関数）に切り出して JVM 単体テストしている。画面側の登録方法（`useAndroidBackHandler`）を含む詳細は `settings-panel-navigation-notes.md` を参照。

## アカウント追加（別 Activity 方式）

- `window.add_child()` は Tauri 2 の Android 実装では使用不可。当初アカウント追加もポップアップと同様 `add_child()` で実装予定だったが不可能と判明し、別 Activity 方式（`WebviewWindowBuilder` を使用し、ラベルのケバブケースがパスカルケースの Activity クラス名に対応、`AndroidManifest.xml` に登録）に変更した。
- `WebviewWindowBuilder::build()` を呼んだ直後、Android の IPC ルーティング先が新規 Activity の WebView に切り替わる。そのままコマンドが `Ok(...)` を返すと、コールバックが新規 Activity 側に届いてしまい、呼び出し元（メイン WebView）の `invoke()` Promise が永久に unresolved になる。対策として `build()` を `tokio::spawn` 内に隔離し、`Ok(...)` を `build()` より先に返している。
- x.com は SPA であり、ログイン後の `/home` 遷移は `pushState` によるもの。Android WebView の `onPageStarted` は `pushState` では発火しないため、Rust 側の `WebviewWindow::url()` ポーリングでは遷移を検知できない（デスクトップ版は Chromium の挙動でこのポーリングが機能するため非対称）。対策として `location.pathname` を見る init script 経由の JS ポーリングに切り替えている。
- Rust から `window.close()` しても Android の別 Activity（アカウント追加用）は閉じない（multi-window の close dispatch が機能しない）。Kotlin 側（`AddAccount.kt`）が自分で sentinel ファイル（`app_data_dir()` 配下の `add_account_login_complete` / `add_account_login_cancelled`）を書いて `finish()` し、Rust の `open_add_account_window` がそのファイルを 500ms 間隔でポーリングして完了を検知する方式で回避している。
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
- 副作用: invoke はダウンロード完了まで解決しないため、その間 JS は `downloading` の進捗（不確定）のまま待つ。`awaitingInstall` はインストーラ起動後だけ通知する。
- 同一署名であることが上書き更新（アンインストール不要）の前提条件。署名が変わると自己更新は失敗し、ユーザーは手動再インストールが必要になる。
- APK の整合性は GitHub アセットの `digest`（`sha256:<hex>`）を `install_apk_update` の `expected_sha256` として渡し、Kotlin 側 `ApkHashVerifier` で検証してからインストーラを起動する。URL は自リポジトリの Releases ダウンロード URL に限定され、呼び出し元は main ウィンドウのみ（`commands/update.rs` の `validate_install_request`）。
- GitHub Release の資産名判定（`src/lib/githubRelease.ts`）は `.apk` 拡張子で最初にマッチしたものを使う実装。将来 Release に複数の `.apk`（アーキテクチャ別など）を置くと、意図しない資産を掴むリスクが仕様上ある。
- バージョン比較は `.`/`-`/`+` 区切りの数値パースによる簡易版で、プレリリースタグの大小関係などは考慮していない。

## Cookie 共有まわり

- `api.x.com` はカラム WebView のホストと別ドメインのため、`CookieManager.setAcceptThirdPartyCookies(wv, true)` を設定しないと v1.1 API が 401 になる。
- Profile API 非対応端末では「WebView 生成時 → loadUrl 前に Cookie 設定」という順序が必須。共通化ヘルパーを触る際もこの順序を壊さないこと。
- 再認証（既存アカウントの Cookie を新規ログイン結果で上書きする機能）まわりでは、プロファイル対応端末においてアカウント追加用 WebView とカラム用 WebView が同一の `account-{accountId}` プロファイルを共有しており、`x_cookies.txt` は非対応端末向けのフォールバックスナップショットに過ぎない点に注意する。`migrateLegacyCookies` はプロファイル初回作成時のみ実行されるため、上書きはファイル更新だけでは既存プロファイルに反映されず、一時プロファイルの Cookie を対象プロファイルの `CookieManager` へ明示的に転記（クリア → 注入 → flush）する必要がある。

## 動画ダウンロード（column WebViewへの新規JavaScriptブリッジ追加）

- 動画長押しメニュー（`video_long_press_menu.ts`）から Rust へダウンロード要求を送るため、column WebView にも popup と同様の `addJavascriptInterface` ブリッジ（`VideoDownloadRequestBridge`）を新設した。**column WebView には元々 Tauri IPC もこの種のブリッジも一切無かった**（モバイルタブバーの節参照）ため、column WebView に何らかの操作を Rust へ届けたくなった場合、popup 用ブリッジ（`PopupSessionBridge`）をそのまま転用することはできず、`ColumnWebViewManager.createColumnWebView` 内で個別に `addJavascriptInterface` を登録する対応が必要になる。今後同様のニーズが出た場合の前例として記録する。
- 保存処理は SAF（Storage Access Framework、`ActivityResultContracts.CreateDocument`）を使用。`registerForActivityResult` は **Activity 生成完了前（`onCreate` より前）に登録する制約**があるため、`MainActivity` のプロパティ初期化子で生成するクラス（`VideoDownloadController` / `FileChooserLauncher` / `BackupLaunchers`）のプロパティ初期化子で `ActivityResultLauncher` を宣言する必要がある。`onCreate` 内で呼ぶと実行時エラーになる。
- Rust 側でダウンロード → Kotlin 側で SAF 保存という非同期の往復があるため、launch と結果コールバックの間で「どの一時ファイルを保存対象にしているか」を保持する必要がある。保持は `VideoSaveQueue`（`VideoDownloadController` のプロパティ）で行い、要求順に 1 件ずつ保存ダイアログを出す。HLS の動画は映像と音声の保存要求が続けて届くため、当初のように保留中の要求を 1 件だけ持つ実装では後の音声の要求が映像の要求を上書きし、映像ファイルが 0B で作られて一時ファイルも残った。保存ダイアログの表示自体が失敗した要求は一時ファイルを削除して次へ進む（先頭で詰まると以降の保存がアプリ再起動までできなくなるため）。キューのロジックは JVM 単体テストできるよう Android 非依存の純粋クラスにしている（`VideoSaveQueueTest`）。この処理は Rust→Kotlin の一方向呼び出し（`downloadAndInstallApk` と同じパターン）であり、双方向の `@JavascriptInterface` ブリッジ（`PopupSessionBridge` パターン）とは異なる点に注意。混同すると不要なクラスを作ってしまう（保存処理は JS インターフェース用の新クラスではなく `VideoDownloadController` への追加が正しい設計）。
- X の動画がHLS配信のみ（mp4 progressiveが無い）場合、映像・音声が別々のHLSストリームに分離されている（fMP4/CMAF、`.m4s`セグメント）。ffmpeg等を同梱しない制約下では、映像・音声を1本の音声付き動画に多重化（mux）することはできず、別ファイルとして保存する設計にせざるを得ない。この制約は desktop 側にも共通する。

## 動画ダウンロード（進捗表示 + Foreground Serviceによるバックグラウンド中断対策）

- ダウンロードがバックグラウンドで中断される問題への対策として `VideoDownloadForegroundService` を新設した。Android 14(API 34)以降は `AndroidManifest.xml` で `android:foregroundServiceType` の明示宣言が必須（今回は `dataSync`）。`FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_DATA_SYNC` 権限に加え、通知表示には Android 13(API 33)以降 `POST_NOTIFICATIONS` のランタイム許可も必要。**このプロジェクトでは許可リクエストUIをあえて作らず、「許可されていれば通知が出る、無ければ通知は出ないがダウンロード自体は成功する」という割り切りにしている**（`NotificationManagerCompat.notify` は権限が無くても何もしないだけでクラッシュしない）。同様の通知機能を追加する際はこの前例に倣ってよい。
- Foreground Serviceの開始/進捗更新/終了は、Kotlin側で1つの `Service` に対し `Intent.action`（`ACTION_START`/`ACTION_UPDATE`/`ACTION_FINISH`）で分岐する設計にした。`ACTION_START` は `ContextCompat.startForegroundService` → `ServiceCompat.startForeground(..., ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)`、`ACTION_UPDATE` は通常の `startService`（フォアグラウンド化済みのサービスへの追加Intentなので`startForegroundService`不要）、`ACTION_FINISH` は `ServiceCompat.stopForeground(STOP_FOREGROUND_REMOVE)` + `stopSelf()`。
- Rust側からの進捗通知は `MainActivity` の `notifyVideoDownloadStarted()` / `notifyVideoDownloadProgress(fileIndex: Int, fileCount: Int, current: Long, total: Long)` / `notifyVideoDownloadFinished()` を JNI経由で呼ぶ（`call_activity_method`ヘルパー、`(IIJJ)V`のようなJNIメソッドシグネチャ文字列を手書きする必要がある。`I`=int, `J`=long, `V`=void）。`total` は「不明なら0以下」というセンチネル値で表現し、Kotlin側がその場合indeterminateプログレス表示に切り替える設計にした（Option型をJNI越しに渡す煩雑さを避けるため）。
- `handle_android_video_download_request`（Rust）は複数箇所で `?` による早期returnがあるため、そのまま素直に書くと「開始は呼んだが終了(finished)を呼ばずに関数を抜けるパス」が生まれ、Foreground Serviceの通知が消えないまま残ってしまう。**処理本体を `async { ... }` ブロックに包んで結果を一旦ローカル変数で受け、成否に関わらず必ず `notify_video_download_finished()` を呼んでから元の結果を返す**、という構造にして防いだ。早期returnが多い非同期関数で「必ず後始末する」処理を挟みたい場合の定石として記録する。
- 進捗表示自体（desktop側、`popup_toolbar.ts` の `window.__TAURI__.event.listen` でRustの `app.emit_to(window_label, event, payload)` を受信する経路）は、このプロジェクトで初めて使う経路だった（既存のinjectスクリプトは全て `invoke` による一方向通知のみ）。`src-tauri/capabilities/column-webview.json` が popup ウィンドウに許可している `core:default` パーミッションセットには `core:event:default` が含まれており（Tauri v2の `gen/schemas/desktop-schema.json` で確認可能）、追加のcapabilities設定変更なしに動作した。同様にRust→WebViewへイベントを送りたくなった場合、この経路をそのまま使ってよい。なお現在の宛先は `app.emit_to(webview.label(), …)`（呼び出し元 WebView のラベル）で、受け手の JS は `listen` に `{ target: 自ラベル }` を指定する必要がある（既定 target は宛先に関係なく全 emit を受け取るため）。Android は `download_video` を使わないため無関係。
- 失敗の通知: Rust は失敗時に `notifyVideoDownloadFailed()` → `notifyVideoDownloadFinished()` の順に呼ぶ（`finish_android_video_download`。失敗の通知を先に出し、進捗の通知が消えた後に何も残らない時間を作らない）。失敗の通知は Service を経由せず `VideoDownloadController`（`MainActivity.notifyVideoDownloadFailed` から委譲）から直接出し、進捗とは別の ID（1002）、常駐させない（`ongoing=false` / `autoCancel=true`）。前回の失敗の通知は次のダウンロード開始時に消す。チャンネルは `IMPORTANCE_LOW` のままなのでヘッドアップ表示はしない。
- 通知チャンネルの作成は `VideoDownloadNotifications.kt` に共通化した。ダウンロードが開始前（payload 解析・計画の失敗など）に失敗すると Service が一度も起動せずチャンネルが作られておらず、チャンネルの無い通知は捨てられて何も出ないため、失敗の通知側でも作成を保証する必要がある。
- Service に FAIL アクションを足さなかったのは、`ACTION_FINISH` で `stopSelf` した後の `startService` はバックグラウンドからの起動制限で失敗しうるため（失敗の通知は Service の寿命に依存させない）。
- ポップアップの「動画をダウンロード」ボタン（`popup_toolbar.ts`）は、Android では `__mcxPopupBridge` に `downloadVideo` を送り、`PopupSessionBridge` → `AppBridge.onVideoDownloadRequest` で長押しメニューと同じ Rust 処理に渡る。ブリッジも Tauri IPC も無い（届ける手段が無い）ポップアップではボタンを出さない。以前は desktop 専用コマンド `download_video` を呼んでいたため、Android では押しても無反応だった。

### 既知の挙動: 同名で再保存すると「(1)」が付き、保存直後に一時 0B に見える（OS 仕様・記録のみ）

- 保存は SAF `ActivityResultContracts.CreateDocument("*/*")`（`VideoDownloadController.saveVideoLauncher`）で文書を作成し、その後 `openOutputStream` + `copyTo`（`VideoDownloadController` が `VideoSaveQueue` に渡す `write`）で一時ファイルの中身を書き込む。
- 同じ名前の動画を再保存すると、保存先に同名があるため名前の末尾に「(1)」が付く。また、文書の作成からコピー完了までの間は 0B のファイルとして見える。どちらも OS（DocumentsUI / ドキュメントプロバイダ）の仕様で、アプリは介入できない。`IS_PENDING` は MediaStore へ直接書く場合専用で、SAF には使えない。
- 別件の注意（今回は対象外）: コピーは SAF のコールバック（`saveVideoLauncher` → `VideoSaveQueue.onResult`）の中、つまり UI スレッド上で行われる。大きなファイルでは ANR のリスクがある。必要なら別課題として扱う。

## 文字列リソース（多言語）

- 利用者に見えるネイティブ文言は `app/src/main/res/values/strings.xml`（既定＝英語）と `res/values-ja/strings.xml`（日本語）で管理する。**端末の言語に従い、アプリ内の `language` 設定とは独立**（現状は動画ダウンロードの通知文言のみ。進捗の通知＝`VideoDownloadForegroundService` と失敗の通知＝`VideoDownloadNotifications.kt`）。`app_name` / `main_activity_title` は既定のみ。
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

### 実機/エミュレータでの検証手順（ローカルトランスポート）

Google の実クラウドバックアップ・実機間 D2D 転送を使わずに、同一検証を再現する手順。

```bash
# バックアップ有効化・ローカルトランスポート選択
adb shell bmgr enable true
adb shell bmgr transport com.android.localtransport/.LocalTransport

# 重要: トランスポートに残っている過去のバックアップセットを必ず消してから検証すること。
# wipeを省略すると、backupnowが実質何もしなくても（K/Vへのフォールバック等で）
# 古いバックアップセットがrestoreで復元され、あたかも成功したかのように見える
# 誤検証（false positive）が発生する。
adb shell bmgr wipe com.android.localtransport/.LocalTransport com.natsuyasai.multicolumnx

# 復元検証用に主要ファイルのmd5を事前記録しておく（settings.jsonは空アプリでも
# 同一ハッシュになりうる＝復元有無を判別できないため、Cookies DBの方を主たる証拠とする）
adb shell "run-as com.natsuyasai.multicolumnx sh -c 'find /data/data/com.natsuyasai.multicolumnx/app_webview -name Cookies -exec md5sum {} \;'"

# バックアップ実行。Successであることに加え、adb logcatで
# 「Package <pkg> with progress: X/Y」が出力されることを必ず確認する
# （出ていなければonFullBackup()経由でデータ転送されていない疑いが強い。後述）
adb logcat -c
adb shell bmgr backupnow com.natsuyasai.multicolumnx
adb logcat -d | grep -i "with progress"

# 全データ消去→復元
adb shell bmgr list sets   # トークン確認（例: "1 : Local disk image"）
adb shell pm clear com.natsuyasai.multicolumnx
adb shell bmgr restore 1 com.natsuyasai.multicolumnx   # <トークン> <パッケージ名>の順。単に"restore <package>"はサポート外

# md5再取得してCookies DBが事前記録と一致すること、アプリを起動してクラッシュしないことを確認
adb shell am start -n com.natsuyasai.multicolumnx/.MainActivity
```

- **「除外ロジックが実際に機能しているか」を判別できる検証をすること。** `bmgr backupnow` が `Success` を返すだけでは、鍵バリューAPI（空実装）が正常終了しただけの可能性を否定できない（前述の `fullBackupOnly` 漏れのケース）。判別には以下が有効:
  - `bmgr backupnow` / `bmgr fullbackup` 実行中のログに `Package <pkg> with progress: X/Y` が出力されることを確認する（`adb logcat` を都度 `-c` でクリアしてから実行）。これが出ていれば `onFullBackup()` 経由でデータが実際に転送されている証拠になる。出ない場合は鍵バリューAPIにフォールバックしている疑いが強い。
  - 除外対象ディレクトリ配下（例 `app_webview/<Profile>/Service Worker/`）に `dd if=/dev/zero of=... bs=1M count=100` 等で25MBクォータを明確に超えるダミーファイルを作り、`bmgr backupnow` が `Size quota exceeded` にならず `Success` すること、かつ復元後（**`pm clear` → `bmgr restore` 直後、`am start` で起動する前**）に `run-as <pkg> sh -c 'find .../app_webview -iname "Service Worker"'` が空を返すことを確認する。**アプリを起動する前に確認すること**（起動するとWebViewが再初期化し、ディレクトリが自然に再生成されて判別できなくなる）。
  - リリースビルド（`run-as` が使えない debuggable=false）では上記のファイル直接確認ができないため、`bmgr backupnow` の `progress` ログ出力の有無と、復元後にアプリがクラッシュせず起動できることの2点で代替確認する。
- **落とし穴（実際に踏んだ不具合）**: `android:backupAgent` でカスタムエージェントを指定しただけで `android:fullBackupOnly="true"` を付け忘れると、`onFullBackup()` が一切呼ばれず鍵バリューAPI（本実装では空実装）にフォールバックする。この状態でも `bmgr backupnow` は `Success` を返し、`pm clear` → `bmgr restore` 後に**新規インストールと見分けがつかない空の状態**になる（設定・アカウント一切なし、カラム0件で画面が真っ黒になる）。**初回の検証ではこの不具合を見逃しかけた**: `bmgr wipe` をせずに検証したため、ローカルトランスポート側に「以前実際にService Workerを手動退避した状態で取得済みだった、正しい中身のバックアップセット」が残っており、`backupnow`（実際には鍵バリューAPIの空処理で何も転送していない）の後に `restore` すると、その**古いバックアップセットがそのまま復元されて**md5が一致しているように見えてしまった（`Default/Shared Dictionary` だけが復元後に残っていたのも、その古いセットに含まれていた残骸）。**`bmgr backupnow` の `Success` や `md5一致`だけを根拠に「実装が機能している」と判断しないこと。検証の前には必ず `bmgr wipe` で古いバックアップセットを消し、`progress` ログ確認とダミーファイル検証を併用すること。**
- `pm clear` 直後のアプリは OS 上「force-stopped 状態」として扱われ、その状態のまま `bmgr backupnow` を叩くと `Backup is not allowed` で失敗する。**バックアップ対象アプリは事前に一度フォアグラウンド起動しておく必要がある**（`adb shell am start` 等）。同様に、**署名の異なるビルド（デバッグ版⇔リリース版）を入れ替えてインストールすると、インストール時の自動リストアが signature mismatch で失敗し、アプリが force-stopped 状態のままになる**。ビルド種別を切り替えて検証する場合は、インストール直後に必ず `am start` で一度フォアグラウンド起動すること。
- `adb shell run-as <pkg> sh -c '...'` は、複数コマンドを一度に文字列連結して渡す場合、シェル呼び出しの引数分割でクォートが失われ空白を含むパス（`Service Worker` 等）が壊れることがある。**コマンド全体を1つのダブルクォート文字列として `adb shell` に渡す**（`adb shell "run-as pkg sh -c '...'"`）と正しく解釈される。
- **既知の制約（今回の検証では自動確認不可）**: 実際の Google アカウントクラウドバックアップおよび実機間 D2D（Quick Switch / ケーブル移行）が `BackupAgent.onFullBackup()` を同一経路で通るかは、ローカルトランスポートでの検証だけでは完全には裏付けられていない（Android バージョンにより挙動差の可能性が残る）。`fullBackupOnly` 修正後の検証は100MBダミーファイル・空マーカーファイルによる合成データのみで行っており、**実際にログイン済みの複数アカウントを持つ状態でのバックアップ→復元ラウンドトリップは未実施**（メカニズム自体は `Cookies` DBも除外対象外の通常ファイルとして同じ経路で扱われるため理論上は問題ないはずだが、実データでの確認ではない）。リリース前に実機2台での端末移行フローを手動確認する際、この実データラウンドトリップ確認も併せて実施すること。

## 複数カラム表示（列数設定）

- 実装: `src/lib/gridLayout.ts` の `mobileColumnLayout` / `clampMobileColumnCount`、`src/hooks/useMobileColumns.ts` の `mobileLayoutForViewport`。
- 有効列数 = `min(設定値, floor(幅dp / 300), 登録数)`。設定値は 2〜6 にクランプ。幅 600dp 未満は常に 1 列。
- 数値の決定: 1 列あたり最小幅 300dp、列数の上限 6、600dp 未満は 1 列（従来の 2 カラム表示の下限 `MOBILE_TWO_COLUMN_MIN_WIDTH` を維持）は Issue #218 の仕様検討で決めた値。変更する場合は `gridLayout.ts` の定数と本節を合わせて更新する。
- 起動時の復元（`restoreMobileColumns`）は、配置の前に `is_webview_profile_supported` を呼んで対応判定を待つ。判定（`useAppBootstrap`）は非同期で復元より後に終わることがあり、その状態で配置すると対応端末でも最初が 1 列になり、タブを押すまで 2 列に戻らなかった（v0.9.3 以前からの競合。コールドスタート・メイン UI の描画プロセス復旧の直後に出る）。
- 窓の規則: アクティブ位置から連続 N 列を表示。末尾付近では窓が左へずれ、最後のカラムが右端に来る。n=2 は従来の固定 2 カラム配置と一致する（回帰させないこと）。
- 設定変更の反映: 設定を購読せず、設定パネルを閉じたときの `recalculateAllBounds` → `setActiveColumn` 経由で再配置される（ストア更新 → ダイアログを閉じる、の順序に依存）。

## メディアのポップアップ（複数カラム表示時）

Android では、画像・動画のポップアップ表示（全画面）を**複数カラム表示中だけ**有効にする。1 列表示（スマホ・回転後・分割画面）では従来どおりカラム内で開く。設定は既存の `imagePopupEnabled` / `videoPopupEnabled`（アプリ設定のメディアカテゴリ。Esc で閉じる設定は Android では出さない）で、有効条件は「設定 ON かつ複数カラム表示中」。

### 複数カラム表示フラグは Kotlin だけが持つ

- 実装: `MediaPopupFlagSync.kt`（状態と配布）、`MainActivity.setMediaPopupActive`（本体は `MediaLayerHost.setMediaPopupActive`）、`src/services/mediaPopup.ts`（`syncMobileMediaPopupActive`）、Rust コマンド `set_mobile_media_popup_active`（パススルー。Rust に状態は持たない）。
- 値の源泉は `useMobileColumns` が `mobileColumnLayout` の結果から `isMultiColumnLayout(layout)`（表示中が 2 枚以上）で求める。実効列数と常に一致する単一の定義になる。`setActiveColumn`（回転・設定変更・スワイプで通る）と `restoreMobileColumns`（カラム作成前）で同期する。
- **init script に作成時の値を埋め込んではいけない**。column WebView の init script は `addDocumentStartJavaScript` で作成時に固定され、リロード（手動更新・`applyColumnScale`・ログイン復旧）のたびに再実行される。埋め込み値や eval だけの上書きだと、「2 列で作成 → 回転で 1 列 → リロード」で作成時の `true` が復活し、1 列なのにポップアップが開く。
- そこで Kotlin が唯一の保持者となり、(a) 既存文書へ `evaluateJavascript`、(b) 各カラムの小さな document-start script（`window.__mcxMultiColumnActive = <bool>;`）を `ScriptHandler.remove()` → 再追加で差し替え、(c) 新規カラム作成時（`registerColumn` が現在値で登録）と `showColumnWebView`（paused 中の eval 取りこぼしの保険）で再適用する。UI スレッドで直列化するので作成と更新が競合しない。値が変わったときだけ配布し、既定は無効。
- `columnBuildSignature` に列数を入れない（回転のたびに全カラムが再構築される）。設定（画像／動画の ON/OFF）の変更は、既存どおり署名差のカラムの再構築で反映する。
- `setMediaPopupActive` は JNI から呼ぶため `proguard-rules.pro` の keep ルールが必須（リリースビルドでしか症状が出ない。上の「ProGuard keep ルールの同期」参照）。

### 要求の経路（column → ネイティブ → Rust）

`window.__mcxMediaPopupBridge.postMessage(JSON)`（`{ type: "openMediaPopup", url }`）→ `MediaPopupBridge(columnId)`（`addWebMessageListener`。`acceptBridgeMessage` でメインフレーム・許可オリジンのみ）→ `AppBridge.onMediaPopupRequest(label, url)` → JNI `Java_..._AppBridge_onMediaPopupRequest` → `open_media_popup_from_android` → 共通関数 `open_media_popup_mobile`（mobile 版 `open_popup_window` と共用）。

- **送信元カラムを JS に申告させない**。`MediaPopupBridge` が閉包で持つ `columnId`（= Rust の registry ラベル）を使い、ポップアップは送信元カラム自身のアカウントで開く（`ApiRateLimitBridge` と同型）。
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

- エミュレータ（タブレット AVD、幅 600dp 以上）で 2 列表示 → タイムラインの画像・動画をタップ → 全画面ポップアップが開く → 戻る → 回転（1 列）でカラム内表示に戻ることを確認する。X への外部影響のある操作はしない。
- **リリースビルド（R8）で `setMediaPopupActive` が呼べること**を必ず確認する。

## メディアの拡大表示（長押し）

設定 `mediaPreviewEnabled`（既定は OFF）が ON のとき、投稿の画像を長押しすると画面全体の拡大表示を出し、動画と GIF を長押しすると「拡大表示」「動画をダウンロード」「動画をポップアップで表示」のメニューを出す。列数は条件にしない（1 列でも出る）。OFF のときは起動スクリプトに含めないので、従来の長押しの挙動のまま。PC のホバーと共有する部分と違いは [media-preview-notes.md](media-preview-notes.md)。

### 構成

```
inject（カラム / ポップアップ）               Kotlin                                              Rust
media_preview_touch.ts ──postMessage──▶ MediaPreviewBridge（指の記録で確認）──JNI──▶ commands/media_layer.rs
  contextmenu をきっかけにする            （__mcxMediaPreviewBridge）                  設定・URL の検証、文言の組み立て
                                        MediaLayer（contentRoot 最上位のネイティブ View）◀──JNI── showMediaLayer(sourceId, spec)
                                          長押しメニュー / 画像（ImageView）/ 動画（VideoView）
                       ◀──evaluateJavascript onPlaying / onClosed / onPopupSelected──
```

| ファイル                                         | 役割                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `media_preview_touch.ts`                         | 指の観測、対象の判定、ネイティブへの要求、表示中の動画の一時停止と自動更新の持ち越し |
| `media_preview_touch_logic.ts`                   | 長押しで出すかを決める状態機械（DOM に触れない）                                     |
| `MediaPreviewBridge.kt`                          | `openMediaPreview` を読み（長さ→解析）、間隔・指の記録を確かめて `AppBridge` へ渡す  |
| `MediaGestureGate.kt`                            | WebView ごとの指の記録。要求の受付と表示時の確認（同じ押下か）、メニューを置く位置   |
| `commands/media_layer.rs`                        | ページの申告を検証し、文言を足した重ね表示の内容（JSON）を作る                       |
| `MediaLayerSpec.kt` / `MediaLayerUrls.kt`        | その JSON の読み取りと、URL の再検証                                                 |
| `MediaLayerController.kt`                        | 重ね表示の状態と操作（View は `MediaLayerPort` の向こう。JVM テストする）            |
| `MediaLayer.kt` / `MediaLayerView.kt`            | `MediaLayerPort` の実装と View（基底・長押しメニュー・拡大表示）                     |
| `MediaMenu.kt`                                   | メニューの項目と位置                                                                 |
| `MediaPreviewLoad.kt`                            | サムネイルと本体の読み込みの状態（PC の拡大ページと同じ規則）                        |
| `MediaImageLoader.kt` / `MediaImageDownload.kt`  | 画像の読み込み（大きさの上限、接続の打ち切り）                                       |
| `LayerTapDetector.kt` / `MenuDismissDetector.kt` | 重ね表示を閉じる操作の判定                                                           |
| `ScreenShape.kt`                                 | 画面の向きと大きさ（変わったら閉じる）                                               |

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

経路: カラム WebView の `OnTouchListener`（`ColumnWebViewManager.attachColumnTouchListener`）→ 判定 `ColumnTouchResolver` → `AppBridge.onColumnTouched(label)` → JNI（`android_bridge.rs`。ラベル `column-<カラムID>` からカラム ID を取り出す）→ event `mobile-column-touched`（payload はカラム ID）→ `useMobileColumns` が検証して `setActiveColumn(id, { keepWindow: true })`。Tauri コマンドは増えないので ACL の変更はなく、Rust から呼ぶ `MainActivity` のメソッドも増えないので ProGuard keep ルールの変更も不要（`AppBridge` の `external fun` は native メソッドの keep ルールで保護される）。

- **リスナーは `false` を返す**。`true` を返すとスクロール・タップ・長押しが WebView に届かなくなる。例外は、拡大表示の重ね表示を出すときに取り消した操作の残りだけ（次に指を置くまで `true`。「メディアの拡大表示（長押し）」）。
- **Kotlin はタッチ時に `activeColumnWebViewId` を書き換えない**。選択中カラムの正は React で、React はダイアログ表示中・非表示カラム・削除済みカラムの通知を無視する。Kotlin 側で先に書き換えると、無視された場合に戻る操作の対象などがずれる。切り替わった場合は `setActiveColumn` がアクティブを最後に `showColumnWebView` するので、そこで更新される。
- **画面の左右端（システムのジェスチャー領域。`WindowInsetsCompat.Type.systemGestures()` の left / right）で始まった操作は、指を離した時点（ACTION_UP）で通知する**。端からの操作は端末の戻るジェスチャーになりうる。指を置いた時点で切り替えると、戻る操作の対象が直前に触れた端のカラムに変わってしまう。戻るジェスチャーとして扱われた操作は ACTION_CANCEL になるので通知しない。端以外は指を置いた時点（ACTION_DOWN）で通知する。
- **2 本目の指は判定に使わない**。2 本目の指は別の View に ACTION_DOWN として届くため、`ColumnTouchResolver`（全カラムで 1 インスタンス）が操作中のカラム（owner）を保持し、離すか取り消されるまで他のカラムを無視する。カラム削除時は `forget` で状態を捨てる。
- **配置し直しは `keepWindow: "sameCount"`**。指で右側のカラムを選んだ後に、アクティブ位置を基準に配置し直すと表示中のカラムの組がずれる。そのためリサイズ・ダイアログを閉じる・UI 倍率変更で通る `recalculateAllBounds` の mobile 分岐は、表示列数が変わらない限り現在の組を保つ（列数が変わる場合は従来どおりアクティブ基準）。
- 起動時・全再構築（`restoreMobileColumns`）の途中で通知が来た場合は、その選択で配置し直して復元を打ち切る（元の対象で上書きしない）。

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

`MainActivity.handleRendererGone` → `ColumnWebViewManager.handleRendererGone` → `ColumnRendererRecovery` → `AppBridge.onColumnRendererGone(label)` → JNI（`android_bridge.rs`。ラベルからカラム ID を取り出す）→ 既存の event `column-webview-crashed`（payload はカラム ID。Linux と共通）→ `useColumnCrashRecovery` → `recreateColumnWebview`。Tauri コマンドは増えないので ACL の変更はなく、Rust から呼ぶ `MainActivity` のメソッドも増えないので ProGuard keep ルールの変更も不要。JNI 関数は **`MAIN_ACTIVITY` のロックを取らない**（Rust がロックを持って UI スレッドを待つ経路と互いに待つため）。`TAURI_APP` は clone してロックを放してから emit する。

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
- `AddAccount` にも `onDestroy` を足し、`webViewRef` を取り出して null にしてから親から外して破棄する（`WebViewTeardown` を使う）。センチネルの書き込みやプロファイルの削除はしない。描画プロセスの死亡処理と同じ参照を見るので二重破棄にならない。
- **許容する残留**: Tauri とプラグイン（通知など）が、最初の Activity と、その破棄済みのメイン UI の WebView オブジェクトを持ち続ける（外部ライブラリ。増え続けはしない）。そのため GC 後の Activities は 2、WebViews は「カラム数 + 2」まで許容し、2 回目以降の作り直しで増えないことを確認する。
- **既知の警告（Tauri 由来。動作への影響なし）**: 作り直すたびに logcat へ `W cr_AwContents: Application attempted to call on a destroyed WebView` が 1 回出る。Tauri の `AppPlugin`（`tauri` クレート同梱の `mobile/android/.../AppPlugin.kt`）は、最初の `onWebViewCreated` で受け取ったメイン UI の WebView を `private var webView` に持ち続け（`PluginManager` は読み込み済みのプラグインを読み込み直さない）、新しい画面の `RustWebViewClient.doUpdateVisitedHistory` → `TauriActivity.onWebViewHistoryChanged` → `PluginManager` → `AppPlugin.updateCallback` で、破棄済みの古い WebView の `canGoBack()` を呼ぶ。修正前は古い WebView を破棄していなかったので出なかった。`updateCallback` が切り替えるのは古い画面に登録された戻る操作のコールバックだけで、アプリの戻る操作は `MainActivity` が自前で処理しているため影響しない。破棄の前に WebView のコールバックを外しても消えないことを実測で確かめた。アプリ側で消すには、履歴更新の通知を止める（Tauri の全プラグインへの通知が止まる）か、リフレクションで `AppPlugin` の private なフィールドを書き換える（Tauri の更新で壊れうる）しかないため、どちらも採らない。
- **`configChanges` に `fontScale` を足して作り直しを避ける方法は採らない**。実測で、表示中のメイン UI とカラムの文字サイズが追従しなくなり、新しく作った WebView とだけ大きさが食い違った。作り直しによって端末の設定に追従する現在の挙動を保つ。
- 別件（今回は含めない）: 文字サイズを変えた後にアプリ UI の文字が二重に拡大されて見える件（`html` の指定 20.8px に対し計算値 27.04px）。

### 再現・検証方法

CDP でカラムの WebView に `Page.crash` を送る（`chrome://crash` への遷移でも再現する）。エミュレータでは `adb forward` で WebView の devtools ソケットへ接続する。表示中・非表示のカラム、ホームキーでバックグラウンドにした状態、連続クラッシュ（上限で止まったカラムを再読み込みで戻せること）を確認する。

## メイン UI の文字サイズ（textZoom の固定）

`MainActivity.onWebViewCreate` で、メイン UI の WebView だけ `settings.textZoom` を 100% に固定し、端末の文字サイズ（`Configuration.fontScale`）を document-start スクリプトで `window.__mcxDeviceFontScale` として渡す（`MainUiFontScale.kt`）。固定しないと端末の倍率が WebView の文字拡大と `html` の font-size で二重に掛かる。`DOCUMENT_START_SCRIPT` 非対応の WebView では固定も受け渡しも行わない（片方だけにしない）。カラム・ポップアップ・投稿画面・アカウント追加の WebView は変えない。倍率の決定ルールは `ui-scale-notes.md` を参照。`onWebViewCreate` のシグネチャは変わらないので ProGuard keep ルールの変更は不要。

## デバッグビルドでは検出できない不具合

- デバッグビルドは R8（難読化・最適化）が無効なため、ProGuard keep ルール漏れなどの不具合はリリースビルドでしか再現しない。Android 実機確認が必要なタスク（JNI 呼び出し・ProGuard 絡みの変更）は、必ずリリースビルドで最終確認すること。
- Android の署名鍵（アップロード用キーストア）は既存のものを変更禁止。鍵が変わると署名不一致で自己更新に失敗する。
- APK の出力パスは Tauri / AGP のバージョンで階層が変わるため、CI では固定パスではなく検索により動的に解決している。
