# Linux カラム WebView の配置・クリッピング仕様（正式仕様）

落とし穴・テスト方針・AppImage のメディア対応の詳細は [linux-webview-notes.md](linux-webview-notes.md) を参照。

## 2 つの描画方式

| 方式                         | 動く画面       | カラム                                             | 使う条件                                                                                                                 |
| ---------------------------- | -------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 従来の描画（既定）           | X11 / XWayland | 独立した `WebviewWindow`                           | 下のどちらでもないとき                                                                                                   |
| ネイティブ描画（試験的機能） | Wayland        | メインウィンドウの子 WebView（`column_native.rs`） | 設定 `linuxNativeWaylandEnabled` が ON で、Wayland に接続できたとき（`MULTI_COLUMN_X_DISPLAY_BACKEND=x11` の指定が無い） |

方式は設定値ではなく、実際に接続した画面の種類（`linux_display::is_native`）で分岐する。**X11 のまま埋め込むと独立ウィンドウより遅い**ため、片方に統一できない。判断の根拠は [linux-webview-notes.md](linux-webview-notes.md)「ネイティブ描画（Wayland）」。

ネイティブ描画のカラムは親が切り取るため、はみ出しても位置・幅を変えない（`visible_rect`）。メインの中身に全く重ならないときだけ隠す。クラッシュの検知と復旧は両方式で同じ。**以下の配置の仕様は、従来の描画だけのもの。**

Windows / macOS ではカラムは `window.add_child()` の子 WebView で、親ウィンドウのクライアント領域によって自動的にクリップされる。一方 **Linux の従来の描画ではカラムが独立した `WebviewWindow`（OS ネイティブウィンドウ）** のため親クリップが効かず、横スクロールで画面端にはみ出すカラムの表示を Rust 側の座標計算で明示的に制御する。このロジックは `resize_column_webview`（`src-tauri/src/commands/webview/column.rs`）の純粋関数 `linux_column_layout` に集約されている。

仕様（横スクロール時の各カラムの可視領域）:

- **ウィンドウは常に画面内（論理 X 座標 `>= 0`）に配置する**。Linux の WM はウィンドウ X 座標を画面内へクランプするため、負の座標を指定して「スクリーン左端で自然クリップ」させる方式は機能しない（左端カラムが全幅のまま左端に居座り、完全に画面外になるまで縮まないデグレードを引き起こす）。
- **左右対称の「幅クリップ」**: 画面端にはみ出したカラムは、はみ出した分だけ幅を縮めて表示する（左端・右端とも同じ挙動）。可視領域は `left = max(0, x)` 〜 `right = min(x + width, ウィンドウ幅)` で求め、幅 `right - left` で配置する。
- **完全に画面外**（`x + width <= 0` または `x >= ウィンドウ幅`）のカラムは `hide()` する。
- **起動時（一斉読み込み）は `visible(false)` で非表示作成**し、カラムは 1 秒間隔で 1 件ずつ作成する。**作成し終えたカラムから順に表示する**: 次のカラムを作る直前（前のカラムを作ってから約 1 秒後）に `recalculateAllBounds`（→ `resize_column_webview`）で、WM が確定した座標へ**作成済みのカラムだけ**を配置して `show()` する（未作成のカラムへ `resize_column_webview` を送らない。`useDesktopColumns` の `restoringRef`）。最後の 1 件を含む全カラムは、全作成後の `recalculateAllBounds` で配置・表示する。作成の直後に表示しないのは、WM がウィンドウ位置を確定する前に誤った座標で可視化すると WebKit WebProcess が不正状態で起動し、カラムが空白になるため。ダイアログ表示中の一斉読み込みは、途中の配置を行わず画面外の座標で作成する。
- **非表示→表示のときは表示後にも位置・幅を当て直す**。直前まで非表示だったカラムを表示するときは、表示前に位置・幅を設定して `show()` した後、もう一度同じ位置・幅を設定する（WM によっては map 前のウィンドウへの位置指定を無視し、map 時に位置を決め直すため）。直前まで表示中のカラムは表示前の 1 回だけ設定する。操作列は純粋関数 `linux_column_window_ops` で決め、単体テストで固定している。
- **位置と幅は 1 回の指定でまとめて適用する**。位置と幅を別々に指定すると、GTK3 は位置（move）を即時に送り、幅（resize）はアイドル時まで遅らせるため、呼び出し順に関係なく移動が先に WM へ届く。画面右端で「右へ移動しつつ幅を縮める」とき、移動の時点ではまだ旧幅のため WM（Mutter）が画面内に収まるよう X 座標を `画面幅 - 旧幅` へ補正し、その後に幅だけが縮んで左隣のカラムに重なる（右端まで横スクロールしてから Ctrl+1 などで左端へ戻ると、ウィンドウ右端にかかるカラムが必ずずれていた）。そのため GTK 側の要求サイズ・位置を更新したうえで `GdkWindow::move_resize` で位置と幅を 1 回で送る。非表示・表示を含む操作列は、実行順序を保つため 1 つのメインスレッド処理の中で GTK を直接操作して適用する。
- **再配置は直列化する**。`recalculateAllBounds` のデスクトップ処理は `serializeLatest`（`src/lib/serializeLatest.ts`）で包み、同時に実行する再配置は 1 件まで、実行中に来た要求はまとめて完了後に最新の状態（スクロール位置など）で 1 回だけ実行する。前回の `resize_column_webview` の完了を待たずに次を投げると、同じカラムで古い位置指定が新しい位置指定を追い越して最後に残り、横スクロール後に 1 カラムだけ途中の位置・幅のまま残ることがあった。`await recalculateAllBounds()` は、呼び出し以降に開始した再配置の完了まで待つ。

`linux_column_layout` は純粋関数として example テストとプロパティテスト（`x_offset >= 0` など WM クランプ回避の不変条件）で仕様を固定している。**このクリッピング挙動を変更する場合は、必ず `linux_column_layout` のテストで仕様を表現してから実装すること**（過去にインライン実装のままテストなしで挙動が変わりデグレードした経緯がある）。

## WebProcess クラッシュ対策（横スクロール・スリープ復帰）

Linux の独立 `WebviewWindow` は WebKitGTK の WebProcess で描画されるが、(1) 横スクロールで `resize_column_webview` が高頻度に連続発火したとき、(2) スリープ復帰後などに、WebProcess がクラッシュして白画面/フリーズになることがある。次の3層で予防と復旧を行う:

- **予防（スクロール）**: スクロールバー操作 → 全カラム再配置を `rafThrottle`（`src/lib/rafThrottle.ts`）で 1 フレーム 1 回に間引き、`resize_column_webview` の連続発火を抑える（`useDesktopColumns.handleScrollbarScroll`）。さらに再配置は直列化（上記）しているため、前回の再配置が終わるまで次の IPC は発行されない。
- **自動復旧**: カラム作成時に webkit2gtk の `connect_web_process_terminated` を接続し、クラッシュ時に `column-webview-crashed`（payload=columnId）を emit する。TS 側 `useColumnCrashRecovery` が当該カラムを再生成して自動復旧する。複数のカラムが同時に落ちたときは、表示中のカラムから 1 秒間隔で 1 件ずつ再生成する（全プラットフォーム共通）。無限ループを防ぐため復旧には二重のガードを設ける: (a) 直近再生成から `CRASH_RECOVERY_COOLDOWN_MS`（5秒）以内の重複クラッシュは無視、(b) 同一カラムの連続再生成が `MAX_CRASH_RECOVERY_ATTEMPTS`（3回）に達したら自動復旧を諦めて手動再読込に委ねる。ただし `CRASH_RECOVERY_STABILITY_RESET_MS`（60秒）以上安定稼働してからのクラッシュは新規事象として試行回数をリセットする（スリープ復帰などでの再発は再び自動復旧できる=バックオフ）。
- **手動復旧**: カラムヘッダの「⟳ ページを再読み込み」ボタンはデスクトップでは `location.reload` ではなく WebView 自体の再生成（`recreateColumnWebview`）を行い、`location.reload` が効かない白画面からも復旧できる。モバイル（Android ネイティブ WebView）は通常ページ再読み込み（eval）だが、描画プロセスの異常終了で WebView を失ったカラム（`lostColumnRegistry`）と埋め込み設定が古いカラムは作り直す（`reloadColumnOrRecreate`。Android の復旧は `android-notes.md`「WebView レンダラーの異常終了」）。この自動復旧のクールダウン中の再クラッシュの扱いは Android のみ「明けた時点で 1 回作り直す」で、Linux の仕様（クールダウン中は無視）は変わらない。

webkit2gtk は wry と同一バージョン（`=3.1.0`, `v2_40`。`gtk` は `=0.19.0`）を `[target.'cfg(target_os = "linux")'.dependencies]` でピン留めする（`PlatformWebview::inner()` の戻り型を一致させるため）。

## AppImage への GStreamer 同梱（必須）

`tauri.conf.json` の `bundle.linux.appimage.bundleMediaFramework` は **`true` を維持すること**。AppImage は `LD_LIBRARY_PATH` を同梱ライブラリに向けて動作するため、GStreamer プラグイン（`appsink`=gst-plugins-base、`autoaudiosink`=gst-plugins-good ほか）を同梱しないと、同梱 WebKit が動画/音声再生時に見つからないメディア要素（NULL）へ `g_signal_connect` して **WebProcess がクラッシュ（reason=Crashed）** する。x.com の home タイムラインは動画を含むため、可視状態のカラムが起動直後からクラッシュ → 上記自動復旧が延々と再生成する無限ループに陥る（システムに GStreamer が入っていても AppImage 内からは参照されないため `pnpm tauri:dev` や素のバイナリ実行では再現せず、AppImage 起動でのみ再現する点に注意）。

同種の不足を deb 版でも防ぐため、`bundle.linux.deb.depends` に `gstreamer1.0-plugins-{base,good,bad}` と `gstreamer1.0-libav` を明記している。

同梱が必須の要素（いずれも `tauri.conf.json` の `bundle.linux.appimage.files` で配置）:

- **`videoparsersbad`（`h264parse`）と `codecparsers`**（`libgstvideoparsersbad.so` / `libgstcodecparsers-1.0.so.0`、加えて依存の `libgstcodecs-1.0.so.0`）。X の動画は MP4（`stream-format=avc`）で、`openh264dec` は `byte-stream` しか受け付けないため、変換役の `h264parse` が無いと動画がデコーダに繋がらず再生できない。
- **AAC デコーダ**: AAC-LC プロファイル限定の `libfdk-aac` + GStreamer `fdkaac` プラグイン。AAC-LC のコア特許が失効済みと判断し、CI で `gst-plugins-bad` から `fdkaac` エレメントのみを自前ビルドして同梱する。

**同梱してはならないもの**: `libopenh264.so.7`。Cisco の特許ロイヤリティ負担は「Cisco 自身の配布チャネルから直接ダウンロードする」場合にのみ適用されるため、Cisco 公式サーバーから直接ダウンロードする方式（Firefox/Chromium と同じ方式）の Rust コマンド `download_and_enable_h264` で取得する。OpenH264 のグルー（`libgstopenh264.so`）と VA-API プラグイン（`libgstva.so` / `libgstva-1.0.so.0`）は `usr/share/multicolumnx/gst-optional/` に置き、linuxdeploy の依存解決の対象外にして `libopenh264` / `libva` が自動同梱されないようにしている（`libva` はホストのものを使う）。

**リリースランナーに `gstreamer1.0-plugins-bad` を入れない**: linuxdeploy-plugin-gstreamer はシステムのプラグインディレクトリ全部を同梱するため、入れると Ubuntu の `openh264` プラグイン経由で `libopenh264` が AppImage に再混入する。この前提は CI の `scripts/verify-appimage-media.sh`（`libopenh264*` / `libva*.so*` を含まないこと等を検査）で担保している。

アプリ内では、`check_media_codec_support` で H.264 の可否を判定し、AppImage で未取得なら起動時の案内ダイアログと設定画面から `download_and_enable_h264` を呼べる。詳細は `docs/development/linux-webview-notes.md`「AppImage の H.264/AAC コーデック対応」を参照。
