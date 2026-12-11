# プロジェクト構成

`src/`（React フロントエンド）・`src-tauri/`（Rust バックエンド）・Android Kotlin 層のファイル構成と役割。ファイルを追加・移動・削除したらこのノートも更新すること。

```
multi-column-x/
├── src/                              # React フロントエンド
│   ├── main.tsx
│   ├── App.tsx                       # ルートコンポーネント。useApp* フックと App* 表示コンポーネントを組み立てる（フックの呼び出し順に意味がある）
│   ├── types/index.ts                # 型定義（Column, Account, GlobalSettings 等）
│   ├── index.css                     # 配色トークン（--mcx-*）・テーマ別 CSS 変数
│   ├── styles/
│   │   ├── _dialog-fullscreen.scss   # パネル型ダイアログを Android で全画面化するミキシン（詳細: ui-scale-notes.md）
│   │   ├── _dialog-modal.scss        # ネイティブ <dialog> を .overlay として使うためのミキシン modal-overlay（UA 既定の打ち消し。詳細: ui-design-principles-notes.md §7）
│   │   ├── _tokens.scss              # UI 共通デザイントークン（SCSS 変数: space / radius / font-size / duration / tap-target。詳細: ui-design-principles-notes.md）
│   │   └── _mixins.scss              # focus-ring / transition-base / android-tap-target / android-button-gap
│   ├── i18n/                         # 多言語対応の初期化（index.ts=i18next 初期化, resources.ts=辞書の集約, types.ts=AppTFunction 型。詳細: i18n-notes.md）
│   ├── locales/{ja,en}/              # 画面文言の辞書（名前空間ごとの JSON。ja と en でキー集合を一致させる）
│   ├── test-utils/
│   │   ├── japanese.ts               # 英語表示で日本語が残っていないことを検査するテスト用ヘルパー（expectNoJapanese）
│   │   ├── scssBlocks.ts             # SCSS をセレクタ・宣言・include のブロックへ分解する最小パーサと *.module.scss の列挙（契約テスト用）
│   │   ├── uiDesignRules.ts          # UI デザイン原則の検査ルール（checkGrid 等）と例外定数 GRID_EXEMPT / ANDROID_TAP_EXEMPT
│   │   ├── a11y.ts                   # 操作要素がアクセシブルネームを持つことを検査する（expectAccessibleControls）
│   │   ├── tapTargets.ts             # Story 用: Android の当たり判定・隣接ボタン間隔の実測と data-platform の切替
│   │   └── storyTheme.ts             # Story 用: テーマ変数（installThemeTokens）と border-box リセット（installAppReset）の差し込み
│   ├── constants/
│   │   ├── ipc.ts                    # IPC 定数（コマンド名・イベント名・ラベル・スクリプト）
│   │   ├── accountColors.ts          # アカウント識別色のパレット
│   │   └── apiRateLimitLabels.ts     # API レート制限モニターの bucketKey と辞書ラベルの対応表
│   ├── store/useAppStore.ts          # Zustand ストア（設定読み書き・状態管理）
│   ├── lib/
│   │   ├── gridLayout.ts             # グリッド座標計算（純粋関数・calculateGridBounds）
│   │   ├── gridLayout.contract.test.ts  # SCSS の寸法と gridLayout の rem 定数の一致を検証する契約テスト
│   │   ├── uiDesign.contract.test.ts # 全 *.module.scss が UI デザイン原則（余白・文字・動き・状態・枠色・Android 当たり判定）を満たすことを検証する契約テスト
│   │   ├── androidBackHandler.ts     # Android の戻る操作のハンドラ登録簿と `window.__mcxHandleBack` ブリッジ（詳細: settings-panel-navigation-notes.md）
│   │   ├── tabListKeyboard.ts        # タブ列・サイドナビの矢印 / Home / End の移動先計算（純粋関数 nextTabIndex）
│   │   ├── uiScale.ts                # アプリUI倍率の決定ロジック・rem→px 変換（詳細: ui-scale-notes.md）
│   │   ├── log.ts                    # 文脈名付きエラーロガー（plugin-log 連携）
│   │   ├── appError.ts               # Rust の AppError（種別コード＋詳細）の判定と翻訳（describeAppError）
│   │   ├── language.ts               # 表示言語設定（auto/ja/en）の正規化と OS 言語からの解決
│   │   ├── backupRestore.ts          # バックアップ復元ロジック（紐づけ候補・件数集計・accountId 差し替え・エラー文言。純粋関数）
│   │   ├── extensionsSupport.ts      # ブラウザ拡張機能に対応する環境（Windows デスクトップ）の判定
│   │   ├── contrast.ts               # 色のコントラスト比計算（配色トークンの契約テスト用）
│   │   ├── lineListValidation.ts     # 行リスト入力（NG ワード・ホワイトリスト・リポスト非表示ユーザー）の parse / 検証
│   │   ├── scrollRestoreSetting.ts   # 画像縮小表示の切替に連動するスクロール位置復元設定の算出
│   │   ├── theme.ts                  # テーマ解決（ダーク/ライト/システム）
│   │   ├── reauthIdentity.ts         # 既存アカウント再認証時の同一アカウント判定
│   │   ├── apiRateLimit.ts           # API レート制限バケットの severity 判定
│   │   ├── rafThrottle.ts            # requestAnimationFrame 単位のスロットル
│   │   ├── serializeLatest.ts        # 非同期処理を「同時 1 件・実行中の要求は完了後に 1 回へ集約」に直列化（カラム再配置の追い越し防止）
│   │   ├── columnBuildSignature.ts / columnBuildRegistry.ts  # カラム WebView 構築時に埋め込んだ設定の署名と記録（手動再読み込みで再構築が要るかの判定）
│   │   ├── dataDirectoryGuard.ts     # 削除予定のデータフォルダが使用中でないかの判定（詳細: external-column-data-cleanup-notes.md）
│   │   ├── menuOverflowFade.ts       # 横スクロールメニューの隠れている側（フェード表示側）の判定
│   │   ├── githubRelease.ts          # GitHub Releases API 応答の解析（APK 自己更新のハッシュ取得、更新後ダイアログのリリースノート選別等）
│   │   ├── updatePrompt.ts / version.ts  # 更新案内の要否・バージョン比較
│   │   ├── autoReloadTarget.ts       # 自動更新対象カラムの判定
│   │   ├── columnOrder.ts            # TopBar のカラム並び順計算
│   │   ├── linkPopupUrl.ts           # リンクポップアップ URL のスキーム補完
│   │   ├── ngWordPattern.ts          # NG ワードのマッチ判定
│   │   └── repostHiddenUserId.ts     # リポスト非表示ユーザー ID の正規化・検証
│   ├── services/
│   │   ├── columnWebview.ts          # カラム WebView への Tauri IPC 呼び出しを集約
│   │   ├── externalColumn.ts         # 外部 URL カラムのデータディレクトリ操作
│   │   ├── mediaPopup.ts             # モバイルの複数カラム表示フラグ（メディアのポップアップ可否）をネイティブへ同期
│   │   ├── backup.ts                 # バックアップの書き出し・読み込み・復元の IPC 呼び出し
│   │   ├── columnReload.ts           # 手動再読み込みの共通処理（埋め込み設定が変わったカラムだけ WebView を再構築）
│   │   ├── relaunch.ts               # アプリ再起動（Rust の `relaunch_app`）の呼び出し
│   │   ├── extensions.ts             # ブラウザ拡張機能（Windows のみ）の管理コマンドの IPC 呼び出し
│   │   ├── releasePage.ts            # リリース一覧ページを既定ブラウザで開く（固定 URL。opener プラグイン）
│   │   ├── updater.ts                # 自動アップデート（デスクトップ/Android）の IPC 呼び出し
│   │   └── mockUpdater.ts            # 更新 UI 試験用のモック（`VITE_UPDATER_MOCK`。詳細: updater-test-notes.md）
│   ├── hooks/
│   │   ├── useColumns.ts             # カラム操作の公開 API（mobile/desktop 実装と下記の内部フックへ委譲）
│   │   ├── useColumnAddition.ts      # useColumns の内部フック: カラム追加（store 追加と WebView 作成）
│   │   ├── useColumnRemoval.ts       # useColumns の内部フック: カラム削除（WebView 破棄・外部サイトカラムの保存先削除・再配置）
│   │   ├── useColumnRecreation.ts    # useColumns の内部フック: 単一カラムの WebView 作り直し
│   │   ├── useColumnWebviewRebuild.ts # useColumns の内部フック: 複数カラムの WebView の一括破棄・作り直し
│   │   ├── columnWebviewPlacement.ts # useColumns と内部フックで共有する WebView 配置の補助関数（退避 bounds など）
│   │   ├── useMobileColumns.ts       # モバイル: アクティブカラム・スワイプ・起動時復元
│   │   ├── mobileColumnActivation.ts # useMobileColumns の補助関数（アクティブカラム切替・起動時復元）
│   │   ├── useMobileColumnNativeEvents.ts # useMobileColumns の内部フック: ネイティブ（Android）からのカラム操作通知の購読
│   │   ├── useDesktopColumns.ts      # デスクトップ: グリッド再配置・リサイズ監視
│   │   ├── useAndroidBackHandler.ts  # Android の戻る操作のハンドラ登録フック（enabled の間だけ登録）
│   │   ├── useTabListKeyboard.ts     # タブ列・サイドナビの矢印 / Home / End キー移動（`lib/tabListKeyboard.ts` の純粋関数を使う）
│   │   ├── useWebviewEvents.ts       # WebView 発のイベント listen（スクロール・新着数）
│   │   ├── useAppBootstrap.ts        # 起動時の初期化（プラットフォーム検出→設定ロード→カラム復元→表示サイズ適用）
│   │   ├── appControllerTypes.ts     # App が組み立てるフックの戻り値の型（useApp* フック・App* コンポーネントの引数用）
│   │   ├── useAppStartup.ts          # App の起動時初期化（UI倍率→data-platform→Android 戻るの入口→useAppBootstrap→更新確認・H.264・isLinux 導出）
│   │   ├── useAppWebviewEvents.ts    # App のカラム WebView 発イベント購読の配線
│   │   ├── useAppColumnEvacuation.ts # App の退避条件 anyDialogOpen の組み立て（useColumnWebviewEvacuation を呼ぶ。呼び出し位置を動かさない）
│   │   ├── useAppColumnActions.ts    # App のカラム・アカウント操作ハンドラ（ページ再読み込み・タブ操作・カラム追加・TopBar 開閉など）
│   │   ├── useAppDialogHandlers.ts   # App のダイアログ開閉ハンドラ
│   │   ├── useAppSettingsHandlers.ts # App の設定画面まわりの配線（拡張機能の再読込・拡張機能ページのアカウント・設定の適用）
│   │   ├── useAppKeyboardShortcuts.ts # App のキーボードショートカットの配線
│   │   ├── useAppLanguage.ts         # 表示言語を i18next と <html lang> へ反映
│   │   ├── useBackupFlow.ts          # バックアップタブの操作の流れ（書き出し／読み込み→紐づけ→確認→復元）
│   │   ├── useColumnNavigation.ts    # カラムへのジャンプ・スクロールバー追従・手動更新・フォーカスカラム状態
│   │   ├── useH264Setup.ts           # Linux の OpenH264 ランタイム取得・有効化の状態管理
│   │   ├── useMobileSwipeBarSync.ts  # モバイルのスワイプバー（ネイティブオーバーレイ）状態を Kotlin 側へ同期
│   │   ├── useColumnWebviewEvacuation.ts # ダイアログ開閉・TopBar 開閉・UI倍率変化に応じたカラム WebView の退避/復元（effect の順序に依存）
│   │   ├── usePendingColumnRemoval.ts # カラム削除確認ダイアログの保留状態
│   │   ├── useExtensionsReload.ts    # 拡張機能の変更後に全カラムを再読込（二重送信防止）
│   │   ├── useExtensionPageAccountId.ts # 拡張機能のポップアップ / オプションを開くアカウントの導出
│   │   ├── useStartupHardwareVideoDecode.ts # 起動時のハードウェア動画デコード設定を再起動まで保持
│   │   ├── usePlatformAttribute.ts   # <html> に data-platform（android/desktop）を付与
│   │   ├── usePopupWindowHandlers.ts # リンクポップアップ・公式設定ポップアップ・投稿ウィンドウの起動処理
│   │   ├── useSettingsApplyHandlers.ts # カラム個別設定・全体設定の「適用」処理
│   │   ├── useAccounts.ts            # アカウント追加・削除・再認証の公開 API
│   │   ├── useAccountAddition.ts     # useAccounts の内部フック: アカウント追加（ログイン → 名前入力 → 登録）
│   │   ├── useAccountRemoval.ts      # useAccounts の内部フック: アカウント削除と削除保留フォルダの再実行
│   │   ├── accountWindowFlows.ts     # useAccounts の補助関数: ログイン・再認証ウィンドウとのやり取り（desktop / mobile）
│   │   ├── useAutoReload.ts          # 自動更新カウントダウン
│   │   ├── usePendingDataDirectoryCleanup.ts # 起動時に削除予定のデータフォルダを再実行（詳細: external-column-data-cleanup-notes.md）
│   │   ├── useUnsavedChangesGuard.ts # 未適用の変更があるまま設定画面を閉じるときの確認状態管理
│   │   ├── useAppUpdater.ts          # 自動アップデートの確認・進捗表示
│   │   ├── useWhatsNew.ts            # 更新後に前回から今回までのリリースノート（最大3件）を表示
│   │   ├── useTheme.ts               # テーマ（ダーク/ライト/システム）切替
│   │   ├── useUiScale.ts             # アプリUI倍率を <html> の font-size へ反映（端末倍率の測定含む）
│   │   ├── useDialogState.ts         # ダイアログ開閉状態管理
│   │   ├── useEscapeKey.ts           # document の Esc keydown を購読する（ダイアログ外の非モーダル部品用。モーダルダイアログの Esc は ModalDialog が処理する）
│   │   ├── useRestoreFocus.ts        # ダイアログを閉じたときに開く前の要素へフォーカスを戻す（ModalDialog が呼ぶ）
│   │   ├── useOutsideClick.ts        # 要素外クリック検出
│   │   └── useKeyboardShortcuts.ts   # キーボードショートカット処理
│   └── components/
│       ├── ColumnHeader/             # カラムヘッダー（更新・設定・削除ボタン）
│       ├── AppNavigationBar/         # App のナビゲーション（デスクトップの TopBar / モバイルの MobileTabBar の出し分け）
│       ├── AppColumnArea/            # App のカラム領域（カラムヘッダー群・WebView 領域・横スクロールバー）
│       ├── AppPrimaryDialogs/        # App 直下の操作系ダイアログ（リンクのポップアップ・公式設定・カラム追加・アカウント管理）と AppConfirmDialogs
│       ├── AppConfirmDialogs/        # App 直下の確認・通知系ダイアログ（カラム／アカウント削除の確認・アカウント名入力・通知）
│       ├── AppSettingsDialogs/       # App 直下の設定系ダイアログ（アプリ設定・カラム設定・モバイルのタブ操作）
│       ├── AppUpdateDialogs/         # App 直下の更新系ダイアログ（更新・What's New・H.264 取得）
│       ├── AddColumnDialog/          # カラム追加ダイアログ（buildNewColumn.ts=入力から追加するカラムを作る純粋関数）
│       ├── AccountManager/           # アカウント管理ダイアログ（useAccountLabelEditing.ts=表示名編集の状態）
│       ├── AccountNameDialog/        # アカウント名入力ダイアログ
│       ├── StatusMark/               # 成功・警告・選択中を色だけで伝えないための記号（✓ / ⚠）
│       ├── ApiRateLimitIndicator/    # API レート制限モニターのツールバー表示（rateLimitIndicatorModel.ts=深刻度判定・bucket 並びの純粋関数, useRateLimitPopover.ts=開閉）
│       ├── SettingsPanel/            # カラム個別設定パネル（SettingsSections.tsx=セクション部品, columnSettingsTabs.ts=タブ定義（基本 / 表示 / フィルタ / カスタム CSS。外部サイトカラムはタブ無し）, lineListInputs.ts=行リスト入力の parse / 検証, SettingsPanelParts.tsx=タブ列・タブ内容・フッター等の部品, useColumnSettingsTabs.ts=タブの選択・キー操作, useColumnSettingsForm.ts=フォームの下書き・未適用の確認）
│       ├── AppSettingsPanel/         # アプリ全体設定
│       │   ├── settingsCategories.ts # カテゴリ定義・分類・表示条件・下書きキー割当（DRAFT_KEY_CATEGORY）・未適用判定（純粋関数）
│       │   ├── SettingsCategoryNav.tsx  # デスクトップ用サイドナビ（分類見出し＋カテゴリボタン、未適用 / エラーの印）
│       │   ├── SettingsCategoryList.tsx # Android 用カテゴリ一覧（一覧→詳細の 2 階層の一覧側）
│       │   ├── useSettingsCategoryNavigation.ts # カテゴリ切替の状態（Android の一覧→詳細・詳細からの戻る操作）
│       │   ├── useAppSettingsDraft.ts # 共有下書き・未適用判定・適用
│       │   ├── DisplaySettingsSection.tsx / ColumnDefaultsSections.tsx / GeneralSettingsSections.tsx / AppInfoSections.tsx  # 各カテゴリのセクション（AppInfoSections=X公式設定・メンテナンス・このアプリについて）
│       │   ├── LinuxVideoPlaybackSection.tsx # 動画再生（Linux の H.264 有効化）セクション
│       │   ├── ColumnLayoutTab.tsx / ColumnLayoutParts.tsx  # グリッドレイアウト設定タブ（Parts=並べ替え部品）
│       │   ├── useColumnLayoutDraft.ts # ColumnLayoutTab の下書き状態
│       │   ├── PresetsTab.tsx        # カラムプリセット管理タブ
│       │   ├── BackupTab.tsx         # バックアップ／リストアタブ
│       │   ├── ExtensionsTab.tsx     # ブラウザ拡張機能タブ（Windows のみ）
│       │   ├── useExtensionsTab.ts   # ExtensionsTab の状態と操作
│       │   ├── settingsDraft.ts      # 設定画面の draft 型と変換（純粋関数）
│       │   └── columnLayoutDraft.ts  # ColumnLayoutTab の draft 操作（純粋関数）
│       ├── TopBar/                   # 横方向ツールバー（デスクトップ。SortableColumnGroups.tsx=dnd-kit による並び替え, columnDisplay.tsx=カラム表示名・アイコン）
│       ├── H264SetupDialog/          # Linux の H.264 コーデック取得ダイアログ
│       ├── NoAccountsPrompt/         # アカウント未登録時にアカウント管理へ誘導する案内
│       ├── MobileTabBar/             # モバイルタブバー（Android）
│       ├── TabActionDialog/          # モバイルタブ長押しアクションダイアログ
│       ├── LinkPopupDialog/          # リンクポップアップ URL 入力ダイアログ
│       ├── ModalDialog/              # モーダルダイアログ共通部品（ネイティブ <dialog> + showModal()。Tab の折り返し・Esc・初期フォーカス data-autofocus・フォーカス復帰。モーダルは必ずこれで作る）
│       ├── ConfirmDialog/            # 汎用確認ダイアログ
│       ├── UnsavedChangesDialog/     # 設定画面を未適用の変更ありで閉じるときの破棄確認ダイアログ
│       ├── HelpPopover/              # ヘルプ用ポップオーバー
│       ├── ShortcutHelpDialog/       # キーボードショートカット一覧ダイアログ
│       ├── UpdateDialog/             # アプリ更新確認・進捗ダイアログ
│       └── WhatsNewDialog/           # 更新後の What's New ダイアログ（複数バージョン・リリースページへのリンク）
└── src-tauri/                        # Rust バックエンド
    ├── tauri.conf.json
    ├── Cargo.toml
    └── src/
        ├── lib.rs                    # Tauri ビルダー・コマンド登録・ウィンドウ位置復元
        ├── state.rs                  # WebView レジストリ（label → accountId / dataDir）
        ├── ipc_constants.rs          # IPC 定数（Rust 側）
        ├── android_bridge.rs         # JNI ブリッジ（Android WebView 操作）
        ├── acl_contract.rs           # コマンドの capability(ACL) 許可漏れを検知する契約テスト
        ├── log_language_contract.rs  # ログ・expect・panic 等の開発者向けメッセージが英語であることを検査する契約テスト
        ├── linux_codec_env.rs        # Linux のメディアコーデック（GStreamer 等）環境判定
        ├── http_tls.rs               # reqwest クライアントの TLS 設定（rustls の暗号プロバイダ install と証明書検証）の共通処理
        ├── video/                    # 動画ダウンロード（hls.rs=HLS/m3u8 処理, http.rs=HTTP I/O）
        ├── commands/
        │   ├── app_error.rs          # フロントへ返すエラー AppError（種別コード `codes` ＋詳細。文言は返さない）
        │   ├── ui_language.rs        # Rust が使う文言（ウィンドウタイトル等）の ja/en 表 `ui_text` と表示言語の解決
        │   ├── backup/               # バックアップ／リストア
        │   │   ├── mod.rs            #   Tauri コマンド（メインウィンドウ専用。各処理を組み合わせるだけ）
        │   │   ├── format.rs         #   ファイル形式・読み込み検証・エクスポート変換（純粋関数）
        │   │   ├── restore.rs        #   復元の置換計算と検証（純粋関数）
        │   │   ├── snapshot.rs       #   復元直前の自動退避（専用ファイル・世代制限）
        │   │   └── file_io.rs        #   保存・読込のプラットフォーム差（desktop=ダイアログ, Android=SAF）
        │   ├── extensions/           # ブラウザ拡張機能（Windows のみ。OS 非依存ロジックと WebView2 ブリッジに分離）
        │   │   ├── mod.rs            #   管理コマンド（メインウィンドウ専用。Windows 以外は非対応エラー）
        │   │   ├── model.rs          #   データモデル（camelCase 直列化）
        │   │   ├── store.rs          #   settings.json の `browserExtensions` キーへの読み書き
        │   │   ├── manifest.rs       #   拡張の manifest.json 解析
        │   │   ├── chrome.rs         #   Chrome / Edge にインストール済みの拡張機能の検出
        │   │   ├── sanitize.rs       #   拡張フォルダ直下の予約名エントリ検出と除外コピーの作成
        │   │   ├── reconcile_plan.rs #   同期計画（何を Add / Remove / SetEnabled するか）の純粋ロジック
        │   │   ├── executor.rs       #   同期計画の実行器（`ProfileOps` 越しに実行）
        │   │   ├── hresult.rs        #   WebView2 の Add 失敗 HRESULT を AppError コードへ変換
        │   │   ├── service.rs        #   状態操作・検証・reconcile を直列化するサービス層
        │   │   └── webview2.rs       #   WebView2 拡張機能 API への非同期ブリッジ（Windows 専用）
        │   ├── media_preview/        # メディアの拡大表示（デスクトップのみ。詳細: media-preview-notes.md）
        │   │   ├── mod.rs            #   コマンド 3 つと、カラム・ウィンドウの出来事の受け口
        │   │   ├── request.rs        #   呼び出し元・要求の値の検証
        │   │   ├── source_area.rs    #   要求元の画面上の範囲の観測とカーソルの内外の判定
        │   │   ├── cache.rs          #   拡大表示ウィンドウの保存先と、キャッシュを残さないための扱い
        │   │   ├── actor.rs          #   操作を直列に処理するタスク（状態機械の指示を実行）
        │   │   ├── state.rs / state_tests.rs  #   副作用の無い状態機械とそのテスト
        │   │   ├── layout.rs         #   大きさと位置の計算（純粋関数）
        │   │   ├── window.rs         #   拡大表示ウィンドウの生成と OS ごとの表示・非表示
        │   │   ├── activity.rs       #   アクティブ・前面・最小化の観測（OS ごと）
        │   │   ├── window_events.rs  #   拡大表示に関係するウィンドウの出来事の判定
        │   │   └── page.rs / page.html / page.css  #   独自プロトコル `mcxpreview` の固定ページとタイトル通知の解析
        │   ├── preview_media/        # 拡大表示のメディアの種類と URL の検証（url.rs。デスクトップと Android で共有）
        │   ├── media_layer.rs        # Android の長押しの拡大表示の要求の検証と、重ね表示の内容の組み立て
        │   ├── settings.rs           # 設定の保存・読み込み（tauri-plugin-store）
        │   ├── settings_file.rs      # settings.json の破損耐性（アトミック書き込み・起動時の検査と復旧・`.prev` 世代）
        │   ├── settings_store.rs     # Rust 側の設定読み出しヘルパー（store 直接参照）
        │   ├── webview/
        │   │   ├── column.rs         # カラム WebView の作成・削除・リサイズ・URL 解決（Linux 配置・クリッピングを含む）
        │   │   ├── popup.rs          # メディア/リンクポップアップ・セッション切替
        │   │   ├── compose.rs        # ツイート作成ウィンドウ
        │   │   └── external_link.rs  # 新規ウィンドウ要求（target=_blank 等）を既定ブラウザで開く `on_new_window` ハンドラ
        │   ├── account.rs            # アカウントウィンドウ・ログイン検出・再認証（desktop/mobile 分岐）
        │   ├── update.rs             # Android APK 自己更新（呼び出し元制限・URL 許可リスト・SHA-256 検証）
        │   ├── media_codec.rs        # Linux AppImage のメディアコーデック対応状況判定
        │   ├── openh264_fetch.rs / openh264_http_client.rs  # Cisco OpenH264 ランタイムのダウンロード・有効化
        │   ├── relaunch.rs           # アプリの再起動（`relaunch_app`。AppImage では環境・fd を整理して起動し直す）
        │   ├── arch_support.rs       # 対応アーキテクチャ（x86_64）の判定
        │   └── video_download.rs     # カラム上の動画ダウンロード（デスクトップ）
        └── inject/                   # WebView に注入する JS
            ├── _src/                 # TypeScript ソース（Vite でバンドル → *.js に出力）
            │   ├── auto_reload.ts    # 自動更新（新着数報告を含む）
            │   ├── api_rate_limit_monitor.ts # X内部APIのレート制限ヘッダ監視
            │   ├── blur_image.ts     # 画像ぼかし表示
            │   ├── compose_only.ts   # 投稿専用カラム（投稿フォーム以外をスポットライト非表示）
            │   ├── constants.ts      # inject から呼ぶ Tauri IPC コマンド名の一覧（src/constants/ipc.ts と同期）
            │   ├── context_menu.ts   # カスタムコンテキストメニュー
            │   ├── custom_css.ts     # カスタム CSS 適用
            │   ├── dom_observer.ts   # DOM 変化監視を共有する単一 MutationObserver ハブ
            │   ├── header_customizer.ts / headerCustomizerTypes.ts / useHeaderCustomizer.ts / HeaderCustomizer.tsx  # ヘッダー非表示
            │   ├── hide_ad.ts / hide_ad_matcher.ts  # 広告非表示（matcher=広告ラベル・twclid の判定）
            │   ├── hide_grok_button.ts # Grok ボタン非表示（CSS の :has() で隠す）
            │   ├── i18n.ts           # inject の自前 UI 文言の ja/en 切替ハブ（window.__mcxI18n を公開）
            │   ├── image_popup.ts    # メディアリンクをポップアップで開く
            │   ├── keyboard_shortcut.ts # ショートカットキーを main へ転送
            │   ├── media_preview.ts  # メディアの拡大表示のエントリ（PC はホバー、Android は長押し）
            │   ├── media_preview_desktop.ts / media_preview_hover_logic.ts / media_preview_target.ts / media_preview_source.ts / media_preview_video_hold.ts  # 配線・出し方の状態機械・対象判定・URL 抽出・動画の一時停止（media_preview.ts の配下だけが import）
            │   ├── media_preview_touch.ts / media_preview_touch_logic.ts # Android の長押しの配線と状態機械（media_preview.ts の配下だけが import）
            │   ├── media_preview_page.ts # 拡大表示ウィンドウのページ専用（独自プロトコルで返す。X には注入しない）
            │   ├── media_preview_test_dom.ts / media_preview_test_harness.ts  # 拡大表示のテスト用の部品
            │   ├── mediaviewer_autoplay.ts # モバイルの動画拡大表示（/mediaviewer）を開くたびに自動再生
            │   ├── mobile_area_hide.ts  # モバイル用の領域非表示
            │   ├── ng_word.ts / ng_word_matcher.ts  # NG ワードフィルタ
            │   ├── notification_header_hide.ts # 通知ページの設定ヘッダー非表示
            │   ├── popup_toolbar.ts  # ポップアップツールバー（アカウント切替）
            │   ├── popup_toolbar_space.ts # ツールバーの高さ分だけページ下端を空ける（下端固定の部品を持ち上げる）
            │   ├── refresh_loading_logic.ts # 手動更新のローディングバーの状態遷移（純粋ロジック。auto_reload.ts からのみ import）
            │   ├── popup_video_autoplay.ts # ポップアップ動画の自動再生（playButton を click → 生成された video を再生。body 出現後に開始）
            │   ├── repost_hide_matcher.ts # 指定ユーザーのリポスト非表示判定
            │   ├── return_to_last_read.ts / return_to_last_read_logic.ts # 前回の境目へ戻るボタン・写真閲覧後の位置復元
            │   ├── scroll_event.ts   # 横スクロールイベントを main WebView に中継
            │   ├── sidebar_hide.ts   # x.com サイドバー非表示
            │   ├── small_image.ts    # 画像縮小表示
            │   ├── tab_selector.ts   # ホームタブ選択
            │   ├── types.d.ts        # inject スクリプト側の window グローバル型定義
            │   ├── video_control.ts  # 動画自動再生停止
            │   └── video_long_press_menu.ts # 動画の長押し/右クリックメニュー（ポップアップ表示・ダウンロード）
            ├── *.js                  # _src をビルドした成果物（gitignore 対象・直接編集禁止）
            └── mod.rs                # build_init_script / build_popup_init_script
```

Kotlin 層（Android）: 機能単位のサブパッケージに置く（`MainActivity` / `AppBridge` は JNI・マニフェスト・ProGuard 依存のためルート固定）。

```
src-tauri/gen/android/app/src/main/java/com/natsuyasai/multicolumnx/
├── MainActivity.kt                  # ライフサイクル・戻る操作（拡大表示・長押しメニュー→ポップアップ→メイン画面へ問い合わせ→カラム履歴→バックグラウンド）・メイン画面の描画復旧・Rust 向けの窓口（本体は下の各クラスへ委譲）
├── AppBridge.kt                     # Rust JNI 呼び出しの窓口
├── MainPageBack.kt                  # メイン画面への「戻る操作」問い合わせ JS と結果判定（純粋関数）
├── MainRendererRecovery.kt          # メイン画面の描画プロセス終了からの復旧判定
├── MainUiFontScale.kt               # アプリ UI 表示サイズ（フォント倍率）の適用
├── account/                         # AddAccount（ログイン用 Activity・センチネルファイル書き込みで完了通知）/ ReauthUtils（再認証）/ TwidUtils（X ユーザー ID 抽出）/ XUserIdDetector（プロファイルの Cookie から X ユーザー ID を取得）/ WebViewProfiles（WebView Profile API の判定・適用）
├── backup/                          # BackupLaunchers（SAF ダイアログの起動と結果処理）/ BackupFileCopy / BackupFileSelector / BackupRequestStarter / MultiColumnXBackupAgent（Auto Backup・SAF 入出力）
├── bridge/                          # JS ブリッジ: BridgeMessage / BridgeOrigins（形式・許可オリジン）/ WebMessageBridge（exposeBridge）/ ApiRateLimitBridge / MediaPopupBridge / MediaPreviewBridge / PopupSessionBridge / VideoDownloadRequestBridge
├── column/                          # ColumnWebViewManager（カラム WebView の作成・表示・破棄・指の観測・描画プロセス異常終了の復旧）/ ColumnTouchResolver / ColumnWebViewUtils / ColumnRendererRecovery
├── media/                           # 拡大表示と長押しメニュー: MediaLayerHost（重ね表示・指の記録・複数カラム表示フラグの保持者）/ MediaSourceLookup / MediaLayer* / MediaMenu / MediaImageLoader / MediaGestureGate / MediaPopupFlagSync / MediaPreviewLoad / LayerTapDetector / MenuDismissDetector / ScreenShape など
├── popup/                           # PopupWebViewManager（ポップアップのスタック・常駐コンポーズの退避と再表示）/ PopupHelperSlot（ポップアップ用ヘルパー WebView の枠）
├── swipe/                           # SwipeBarController（オーバーレイの生成・更新・撤去）/ SwipeBarOverlayView / SwipeGestureResolver（スワイプ切替バーの描画・ジェスチャー判定）
├── update/                          # ApkInstaller（APK の自己更新のダウンロードとインストーラ起動）/ ApkHashVerifier（SHA-256 検証）
├── util/                            # UiThread（UI スレッド実行の窓口）/ DisplayUtils（dpToPx）/ FileChooserUtils / ThreadUtils / UrlUtils / WebViewTeardown
├── videodownload/                   # VideoDownloadController（SAF 保存・Foreground Service・失敗通知の窓口）/ VideoDownloadForegroundService / VideoDownloadNotifications / VideoSaveQueue（動画ダウンロード）
├── web/                             # WebViewFactory（カラム/ポップアップ共通の WebView 生成・URL ロード・Cookie 設定）/ ExternalLinkWebViewClient / ExternalLinkWebChromeClient（外部リンク・新しいウィンドウ）/ FileChooserLauncher（ファイル選択）/ WebViewDetach
└── generated/                       # Tauri 自動生成（TauriActivity.kt / WryActivity.kt / Rust.kt / RustWebView*.kt / Ipc.kt / Logger.kt / PermissionHelper.kt / proguard-wry.pro）。直接編集しない。package はルートのまま
```

テスト（`src/test/java/.../multicolumnx/`）はテスト対象と同じパッケージに置く（契約テストはルート）。

## ユーザーガイドサイト（docs/.vitepress）

`docs/guide/`（章ごとのページ。英語版は `docs/guide/en/`）を VitePress で GitHub Pages に公開する。ガイドの正本は `docs/guide/` 配下。

```
docs/
├── .vitepress/config.mts   # サイト設定（srcDir・base・日本語（root）/ 英語（en）の locales・日本語検索トークナイザ・サイドバー・editLink）
├── guide/                  # 公開対象（srcDir）。ガイド本文の正本
│   ├── index.md            # はじめに（クイックスタート・概要）
│   ├── install.md / environments.md / screen.md / accounts.md / columns.md / settings.md
│   ├── popup-shortcuts.md / android.md / update.md / faq.md
│   ├── en/                 # 英語版（ページ構成は日本語版と同じ）
│   └── images/             # ガイドのスクリーンショット（pnpm docs:screenshots の出力先）
└── development/ 等         # 開発者向け資料。srcDir の外なので公開されない
```

- 公開範囲は `config.mts` の `srcDir: "guide"` 配下のみ。`development/` `specs/` `superpowers/` は srcDir の外なので公開されない
- サイドバーは `config.mts` の locale ごと（`locales.root` / `locales.en`）の `themeConfig.sidebar` で管理している。**ページを追加・改名・削除したら両言語のサイドバーと `docs/guide/en/` を更新すること**
- 章間リンクは相対リンク（例 `./install`、節指定は `./columns#カラム個別設定`）で書く。デッドリンクはビルドで検出される
- `pnpm docs:build` はデッドリンクがあると失敗する（CI の `frontend` ジョブでも実行）。生成物 `docs/.vitepress/dist` / `cache` は git・prettier の対象外
- デプロイは `.github/workflows/pages.yml`（`main` への push で `docs/**` 等が変わったとき、または手動実行）

## 設定画面（AppSettingsPanel）のカテゴリ構成

上部タブと一般タブ内のグループは廃止し、サイドナビ（Android は一覧→詳細）のカテゴリ単位に統合している。カテゴリの定義・順序・表示条件の唯一の場所は `settingsCategories.ts`（設計判断は `settings-panel-navigation-notes.md`）。順序は上から下。

| 分類         | カテゴリ           | 中身                                                                          | 出し分け                                                                                                          |
| ------------ | ------------------ | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 一般         | 表示               | 表示言語・アプリUIの表示サイズ・カラム内の表示サイズ・テーマ・API残量モニター | 全環境                                                                                                            |
| 一般         | 閲覧・フィルタ     | X 公式設定・グローバル NG ワード・リポスト非表示ユーザー・広告                | 全環境                                                                                                            |
| 一般         | メディア           | 動画設定 / ポップアップウィンドウ / 動画再生(Linux)                           | ポップアップ = desktop のみ、動画再生(Linux) = Linux デスクトップのみ（`isLinux && !isMobile`）、動画設定は全環境 |
| 一般         | カラム既定値       | 既存の全カラムに適用＋自動更新・表示・画像・画像ブラー・カスタム CSS          | 全環境                                                                                                            |
| 一般         | Android専用        | ツイート（X アプリ起動）・スワイプ切替・複数カラム表示                        | mobile のみ                                                                                                       |
| カラム       | カラム配置         | グリッドレイアウト（ページ内の適用）                                          | 全環境                                                                                                            |
| カラム       | プリセット         | レイアウトの保存と読み込み                                                    | desktop のみ                                                                                                      |
| データ・拡張 | 拡張機能           | ブラウザ拡張機能の管理                                                        | Windows のみ（`isExtensionsSupported`）                                                                           |
| データ・拡張 | バックアップ       | 書き出しと復元                                                                | 全環境                                                                                                            |
| アプリ       | メンテナンス       | 全 WebView 再生成・データフォルダ削除再実行（保留があるときのみ）             | 全環境                                                                                                            |
| アプリ       | このアプリについて | 現在のバージョン・更新確認                                                    | 全環境                                                                                                            |

- ページ切替はアクティブなカテゴリだけを描画する。下書きは `AppSettingsPanel` の state（`useAppSettingsDraft`）にあるのでアンマウントしても値は保持される。
- 表示 / 閲覧・フィルタ / メディア / カラム既定値 / Android専用 は 1 つの下書きを共有し、フッターは「キャンセル / 適用」。それ以外は「閉じる」のみ。
- `isMobile` は `useAppStore`、`isLinux` は `useAppStartup`（`src/hooks/useAppStartup.ts` の `useIsLinuxDesktop`）が `platform()` から導出し、`AppSettingsDialogs` 経由で props で渡す。
- Windows / macOS 専用項目は現状無いため `isWindows` / `isMac` 判定は追加していない。追加するときは `useAppStartup.ts` の `isLinux` と同様に `platform()` で導出して props に渡す。
- Storybook の `MobileGroups` 系 Story はストアの `isMobile` を一時的に true にしてモバイル構成を確認できる。
