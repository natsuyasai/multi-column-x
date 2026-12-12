# メディアの拡大表示（PC のホバーと、Android との共有部分）

画像・動画・GIF の上でカーソルを止めると、枠の無い別ウィンドウに大きく表示する機能。別ウィンドウはカラムの外にも広がり、フォーカスを奪わず、マウス操作を受け取らない（クリックやホイールは下の画面に届く）。アプリ全体で同時に 1 つだけ。設定 `mediaPreviewEnabled`（アプリ設定の「一般 > メディア」、既定は OFF）で有効にする。このノートの仕組み（コマンドと別ウィンドウ）はデスクトップだけで、コマンドは `#[cfg(desktop)]` でだけ登録する。Android は同じ設定で長押しから出し、ネイティブの View に表示する（[android-notes.md](android-notes.md)「メディアの拡大表示（長押し）」。共有する部分と違いは下の「Android との共有部分と違い」）。

## 構成

```
inject（カラム / ポップアップ）                  Rust（commands/media_preview/）                拡大表示ウィンドウ（ラベル media-preview）
media_preview_desktop.ts ──show / keep / close──▶ mod.rs → request.rs（検証）
  ホバー判定・対象判定・URL 抽出                     → actor.rs（1 本のタスク）→ state.rs（状態機械）──eval render / clear──▶ media_preview_page.ts
                         ◀──eval onClosed / onPlaying──   layout.rs（配置）・window.rs・activity.rs      ◀──document.title（読み込み結果）──
```

| 層                   | ファイル                             | 役割                                                                                  |
| -------------------- | ------------------------------------ | ------------------------------------------------------------------------------------- |
| inject               | `media_preview.ts`                   | エントリ。有効なとき、PC はホバー、Android は長押し（`media_preview_touch.ts`）を起動 |
| inject               | `media_preview_desktop.ts`           | イベントの購読、待ち時間、コマンドの呼び出し、表示中の監視                            |
| inject               | `media_preview_hover_logic.ts`       | 出す・閉じる判断の純粋な状態機械                                                      |
| inject               | `media_preview_target.ts`            | カーソルの下の要素が対象かの判定（DOM は読むだけ）                                    |
| inject               | `media_preview_source.ts`            | 高解像度画像の URL と、React の fiber からの mp4 の URL の抽出                        |
| inject               | `media_preview_video_hold.ts`        | 拡大表示で再生している間の、元の画面の動画の一時停止と再開                            |
| inject（ページ専用） | `media_preview_page.ts`              | 拡大ページの描画。X のページには注入せず、独自プロトコルが返す                        |
| Rust                 | `mod.rs` / `request.rs`              | コマンド 3 つ、カラム・ウィンドウの出来事の受け口、呼び出し元と値の検証               |
| Rust（全 OS）        | `commands/preview_media/`            | メディアの種類と URL の検証（`url.rs`。Android と共有）                               |
| Rust                 | `source_area.rs`                     | 要求元の WebView が画面上で占める範囲の観測と、カーソルの内外の判定                   |
| Rust                 | `cache.rs`                           | 拡大表示ウィンドウの保存先と、閲覧したメディアのキャッシュを残さないための扱い        |
| Rust                 | `actor.rs` / `state.rs`              | 操作を直列に処理するタスクと、副作用の無い状態機械（入力 → `Effect`）                 |
| Rust                 | `layout.rs`                          | 大きさと位置の計算（物理ピクセル）                                                    |
| Rust                 | `window.rs` / `activity.rs`          | ウィンドウの生成と OS ごとの表示・非表示、アプリがアクティブか・前面・最小化の観測    |
| Rust                 | `window_events.rs`                   | ウィンドウの出来事のうち拡大表示に関係するものの判定                                  |
| Rust                 | `page.rs` / `page.html` / `page.css` | 独自プロトコル `mcxpreview` の応答、描画の指示と文言の組み立て、タイトル通知の解析    |

### 有効化の経路

- カラム: 設定が ON のときだけ `script_parts`（`inject/mod.rs`）が `media_preview.js` を含める（Android も同じ。どちらで動くかはエントリが目印を見て決める）。値は起動スクリプトに埋め込むので `columnBuildSignature` に含め、変更するとカラムを作り直す。
- ポップアップ: `popup_media_preview_script` が `window.__mcxMediaPreviewEnabled=true` と `media_preview.js` を `popup-` の起動スクリプトにだけ足す（同じ `build_popup_init` を使う投稿ウィンドウには足さない）。Android ではあわせて目印 `window.__mcxMediaPreviewAndroid=true` を足す。
- OFF は開いているポップアップにもすぐ効く（`show_media_preview` が呼び出しのたびに保存済みの設定を読む）。ON はポップアップを開き直したときから効く。
- **最大サイズ**（設定 `mediaPreviewMaxSize`: `small` / `medium` / `large`、既定は `large`。アプリ設定の「一般 > メディア」で、PC かつ「メディアの拡大表示」が ON（保存前の下書きで判定）のときだけ選べる）は PC のホバーの拡大表示にだけ効く。OFF の `mediaPreviewEnabled` と同じ経路で、`show_media_preview` が呼び出しのたびに `load_media_preview_max_size`（`settings_store.rs`）で保存済みの設定から読み、`Message::Show` → `NewSession` に載せる。**起動スクリプトには埋め込まず、`columnBuildSignature` にも含めない**（変えてもカラムは作り直さず、開いているポップアップも開き直さずに、次の拡大表示から反映される）。`ShowMediaPreviewRequest`（inject からの要求）にも含めない（ページに申告させない）。保存値が 3 値以外（未知の文字列・数値・null など）でも設定全体の読み込みは失敗させず `large` として扱い、バックアップの復元も拒否せず `large` に丸める。
- **非アクティブでも拡大表示する**（設定 `mediaPreviewWhileInactive`、既定 `false`。アプリ設定の「一般 > メディア」。PC のみで、「メディアの拡大表示」が OFF の間は無効表示）。ON のときだけ、アプリが非アクティブ（他のアプリが前面）でも表示を受け付け、表示中に非アクティブが続いても閉じない。最大サイズと同じ経路で、`show_media_preview` が呼び出しのたびに `load_media_preview_while_inactive`（`settings_store.rs`）で読み、`Message::Show` → `NewSession.allow_inactive` に載せる（起動スクリプト・`columnBuildSignature`・`ShowMediaPreviewRequest` には含めない。バックアップの対象に含む）。値は受け付け時点で固定し、表示中に設定を変えてもその表示には効かない。
- **拡大表示の動画の音**（設定 `mediaPreviewSound`、既定 `true`。アプリ設定の「一般 > メディア」。PC・Android の両方で表示し、「メディアの拡大表示」が OFF の間は無効表示で値は保持する）。`show_media_preview` が呼び出しのたびに `load_media_preview_sound`（`settings_store.rs`）で読み、`Message::Show` → `PreviewContent.sound` → `PagePayload.sound` と渡して、拡大ページのスクリプト（`media_preview_page.ts`）が `video.muted = kind === "gif" || !sound` にする。起動スクリプト・`columnBuildSignature`・`ShowMediaPreviewRequest` には含めない（バックアップの対象に含む）。値は受け付け時点で固定し、表示中に設定を変えてもその表示には効かず、次の拡大表示から新しい値になる。欠落・真偽値でない保存値は ON として扱う。GIF は設定にかかわらず常に無音。音なしでも元の画面の動画の一時停止・再開は変わらない（`Playing` 通知は音の有無に依存しない）。ミュート再生はブラウザの自動再生の制限を受けないため、`play()` が拒否されても、ミュートにして再生し直すことはしない。
  - **`state.rs` の扱い**: `State::show` は `app_active || allow_inactive` を実効値にし、`is_after_activation`（非アクティブ中に数え始めた待ちを弾く）は `allow_inactive` のときスキップする。非アクティブを許す設定なら、非アクティブ中の要求も、復帰直後に非アクティブ中から数えていた待ちの要求も出すのが目的のため（スキップしないと、`Activity` で `was_inactive` になった後は `activated_at` が現在時刻になり、待ち始めがそれ以前の要求が全て弾かれる）。`Input::Tick` は、セッションの `allow_inactive` が true なら `app_active` を true として扱う（`inactive_ticks` の数えと、前面ウィンドウの変化の判定の両方）。最小化・カーソルが対象から離れた 2 回・生存通知の途絶・カラムの移動などの閉じ条件は変えない。
  - 他のアプリが前面のとき `activity::snapshot` は `front = None` を返すため、前面ウィンドウの変化では閉じない。ただしホバーで出るだけで、クリックやキー入力は前面のアプリに届く（拡大ウィンドウはフォーカスを奪わない）。
  - 手動確認: 他のアプリを前面にしたままカラムの画像にカーソルを置いて 0.5 秒止めると出る（`docs/release/pre-release-checklist.md` の W-54）。

## Android との共有部分と違い

| 共有するもの                  | 内容                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 設定と起動の経路              | `mediaPreviewEnabled`、`media_preview.js` のエントリ、`columnBuildSignature` による作り直し（最大サイズ `mediaPreviewMaxSize` と `mediaPreviewWhileInactive` は PC のみ。音 `mediaPreviewSound` は PC・Android の両方（PC は拡大ページの `muted`、Android は `LayerSpec.sound`）。いずれも起動スクリプトに埋め込まず署名にも含めない） |
| `media_preview_target.ts`     | 対象の判定。長押しは `allowPlaying` を指定する                                                                                                                                                                                                                                                                                         |
| `media_preview_source.ts`     | 高解像度画像の URL と、fiber からの動画のデータ（`mcxPreviewVideoData`: variants・mp4・投稿の id）                                                                                                                                                                                                                                     |
| `media_preview_video_hold.ts` | 拡大表示で再生している間の、元の画面の動画の一時停止と再開                                                                                                                                                                                                                                                                             |
| `__mcxMediaPreviewHold`       | `auto_reload.ts` の自動更新の持ち越し（PC は要求から閉じるまで。Android は応答待ちの時間切れがある）                                                                                                                                                                                                                                   |
| `commands/preview_media/`     | `PreviewKind` と URL の検証                                                                                                                                                                                                                                                                                                            |
| `ui_language.rs` の `UiText`  | 読み込み中・失敗の文言（Android はメニューの項目と「閉じる」を追加）                                                                                                                                                                                                                                                                   |

| 違い                   | PC（このノート）                                                       | Android                                                            |
| ---------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 出し方                 | カーソルを止めて 0.5 秒                                                | システムの長押し。動画と GIF は先にメニュー                        |
| ぼかし中のメディア     | 対象外                                                                 | 対象（ぼかしなしで拡大し、カラムのぼかしは変えない）               |
| 再生中の動画と操作部分 | 対象外                                                                 | 対象（`allowPlaying`）                                             |
| 動画の全画面ビューア   | （`vss-scroll-view` の除外はしない）                                   | `[data-testid="vss-scroll-view"]` の内側は対象外                   |
| 要求の経路             | Tauri コマンド（ACL）                                                  | `__mcxMediaPreviewBridge` → JNI（コマンドは無い）                  |
| 表示先                 | 別ウィンドウの固定ページ（`mcxpreview`）                               | 画面全体のネイティブの View                                        |
| 大きさ                 | 作業領域の最大サイズ（40 / 60 / 80%、既定 80%）以内、画素数の 2 倍まで | 画面に収まる大きさまで（2 倍の上限なし。最大サイズの設定の対象外） |
| マウス・タッチ         | 下の画面に届く                                                         | 重ね表示が受け、タップか戻る操作で閉じる                           |
| 持ち越しの解除         | 閉じた通知（要求は捨てられない）                                       | 表示の通知（`onShown`）が無い要求は 2000ms で解除                  |

以降の「動き」「設計判断」「落とし穴」は、断りが無ければ PC の仕組みの説明。Android の要求の検証（`commands/media_layer.rs`）とネイティブの重ね表示の構成は [android-notes.md](android-notes.md)「メディアの拡大表示（長押し）」。

## 動き

### 出す（inject）

- `pointermove` で対象を調べ、画面座標で 5px を超える移動が無いまま 0.5 秒たったら要求する。待ち時間は inject が数える（カーソルの移動を Rust へ送り続けない）。マウス以外、ボタンを押している間、右クリックメニューの表示中は数えない。
- カーソルが動かないまま下の内容が変わった場合（新着の挿入・再描画）は数え始めない。クリックや右クリックをした対象は、カーソルが一度離れるまで出さない。
- リスナーは capture + passive で観測するだけ。`window` の `blur` はアプリ内の別の場所の操作でも起きるので使わない。
- 対象外: ぼかしがかかっているメディア（サムネイルの背景画像の div か、再生が始まって作り替えられた再生部品 `videoPlayer` の inline `filter` に `blur(` がある。切替ボタンで解除すれば対象。`mcxPreviewIsMosaicked`）、閲覧の警告で隠れたメディア、音が出る状態で再生中の動画、動画の再生ボタンと操作部分、写真を開いた画面で表示中のメディア、ダイレクトメッセージ、アイコン画像（サムネイルの URL のパスで種類を分けるので対象にならない）。
- 再生できる URL は video.twimg.com の mp4 のうちビットレートが最大のもの。mp4 が取れない（HLS だけの場合を含む）動画は、サムネイルに「再生できません」を重ねる。GIF はサムネイルの名前からも URL を組み立てられる。

### 閉じる

| きっかけ                                                                                    | 経路                                                          |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| カーソルがページの外へ出る・対象から離れる・押す・スクロール・画面の大きさ変更・非表示      | inject が `close_media_preview`                               |
| 200ms ごとの確認で対象が無い・別のメディアになった・8px を超えて動いた・メニューが開いた    | 同上                                                          |
| 生存通知（`keep_media_preview`）が 2 秒を超えて途絶える                                     | Rust の監視（表示中だけ 100ms 間隔）                          |
| アプリが非アクティブ、またはカーソルが元のメディアか要求元の画面上の範囲に無い状態が 2 回   | 同上                                                          |
| 最小化、アプリ内の別のウィンドウが前面に出る                                                | 同上（メインとカラムは同じ単位に数える）                      |
| カラムの作り直し・削除・WebProcess のクラッシュ（Linux）                                    | `column.rs` → `media_preview::source_gone`                    |
| カラムの位置・大きさが 0.5px を超えて変わる（ダイアログ表示の退避・横スクロール・並べ替え） | `resize_column_webview` → `media_preview::source_bounds`      |
| ポップアップの移動・サイズ変更・閉じる、メインウィンドウの移動・サイズ変更・閉じる          | `lib.rs` の `on_window_event` → `media_preview::window_event` |

Rust の側で閉じた場合は、要求元へ `window.__mcxMediaPreview.onClosed(requestId)` を eval する。生存通知の戻り値 `false` でも閉じたことが分かる。

### 元の画面の動画と自動更新

- 動画の拡大表示の再生が始まったら（`onPlaying`）、同じカラム（ポップアップ）の対象の箱で再生中の動画と、音が出ているほかの動画を一時停止し、閉じると再開する。X が再生し直した場合に止め直すのは 3 回まで。GIF の拡大表示では止めず、再生中の GIF は「音が出ている」に数えない。ほかのカラムの動画は触らない。
- 要求してから閉じるまで `window.__mcxMediaPreviewHold` を true にし、`auto_reload.ts` は引数なしの `triggerReload()`（自動更新）を次の周期へ持ち越す。手動の更新は止めない。

## 設計判断

- **独自プロトコル `mcxpreview` の固定ページ**: アプリ全体の CSP を広げず、このページだけに厳しい CSP ヘッダ（画像は pbs.twimg.com、動画は video.twimg.com、スクリプトとスタイルは自身だけ）と `Referrer-Policy: no-referrer` を付ける。独自プロトコルはすべての WebView に登録されるため、`page::respond` は要求元のラベルが `media-preview` の場合だけ固定の内容を返し、ほかは 404 にする（状態は変えない）。拡大ウィンドウが開ける URL は OS ごとの形だけ（Windows は `http://mcxpreview.localhost/`、ほかは `mcxpreview://localhost/`。Windows 以外の http の形はネットワークへ出る別のページになる）。
- **専用の data directory（`media-preview-webview`）**: アカウントの Cookie を持たない。アカウントのデータを使わないので `browser_extensions_enabled` も付けない。
- **閲覧したメディアのキャッシュを残さない**: Windows と macOS は `incognito(true)` で開く（wry 0.58.2 は WebView2 の InPrivate、WKWebView の `nonPersistentDataStore`。自動再生の指定は環境・設定側にあり影響しない読み）。Linux は使わない: incognito では wry が窓ごとに新しい `WebContext` を作る一方、tauri-runtime-wry 2.13.0 は保存先ごとの「独自プロトコル登録済み」の記録をアプリの終了まで保つため、窓を作り直すと `mcxpreview` が登録されない。代わりに Linux だけ、起動時（拡大表示ウィンドウを作る前）に保存先を削除する。削除できるのはアプリのデータディレクトリ直下のこの保存先だけ（`cache::remove`）。ほかの OS では削除しない（同時に起動した別の実行が使っている可能性がある）。WebView2 ランタイム 101.0.1210.39 未満は incognito を無視する。macOS は data directory の指定が効かないため incognito が頼り。
- **IPC 権限を与えない**: 独自プロトコルのページは Tauri の判定上ローカルなので、ラベル `media-preview` が capability の `windows` / `webviews`（ワイルドカードを含む）に一致すると権限が付く。`acl_contract.rs` の「拡大表示ウィンドウのラベルはどのcapabilityの対象にも一致しない」で固定している。指示は `eval`、結果は `document.title`（`on_document_title_changed`）で受ける。
- **要求元の制限と URL 許可リスト**: コマンドを呼べるのは `column-` / `popup-` のラベルだけ。リモートの X のページから呼べるコマンドなので Rust でも値を検証する。URL は https・ホスト完全一致（画像は pbs.twimg.com、動画と GIF の再生用は video.twimg.com）・ポートとユーザー情報なし・2048 文字以下。座標（±20000 CSS px）・拡大率・大きさ・画素数の範囲を見て、ポインタが元のメディアの矩形の上（端の誤差 4 CSS px まで）にあることを必須にする。描画の指示へは値を JSON にして埋め込む。
- **文言は呼び出し元から受け取らない**: 拡大ページの文言は `ui_language.rs` の `ui_text` から、表示のたびに保存済みの表示言語で作る（切り替えは次の表示から反映）。
- **実際のカーソルが要求元の上にあることを確かめる**: 要求の座標は呼び出し元の申告で、inject の判定を通らない呼び出しもありうる。表示の要求と表示中の監視で、`cursor_position()` が要求元の画面上の範囲（端の誤差 4px × 画面の拡大率まで）にある場合だけ出し続ける。範囲を調べられない場合は出さない。元のメディアの矩形は要求元の WebView の大きさに切り詰める。範囲は `source_area::observe` で調べる:
  - Windows / macOS のカラム（子 WebView）: メインウィンドウの内側の位置 + 子 WebView の位置と大きさ（どれも物理ピクセル）。見えているのはメインウィンドウの内側と重なる部分だけなので、ダイアログの表示や横スクロールで外へ出たカラムは拒否される。
  - ポップアップと Linux のカラム: そのウィンドウの内側の矩形。非表示のウィンドウ（画面外へ出た Linux のカラム）は直前の位置が残るため、`is_visible` が false なら範囲なしとする。
  - macOS の tao はカーソル位置を主画面の拡大率で、ウィンドウの位置をそのウィンドウの拡大率で物理座標にするため、範囲に「主画面の拡大率 / ウィンドウの拡大率」を掛けて合わせる。
- **要求の最小間隔**: 同じ要求元の表示は、直前に受け付けてから 300ms たつまで受け付けない（inject は 0.5 秒待ってから要求するので通常の操作は妨げない）。
- **要求元ごとの記録**（閉じ済みの要求番号・直前の受付時刻・直前の配置）は、要求元の削除・作り直し・終了（`SourceGone`）で捨てる。作り直しの配置の基準は、直後に届く `SourceBounds` で取り直す。
- **操作は 1 本のタスク（アクター）で直列に処理する**: 表示と閉じるの順序の競合を避ける。ウィンドウの操作は main スレッドの応答を待つため、main スレッド（`on_window_event` など）は送るだけで待たない。閉じる要求が表示要求より先に届く場合に備えて、要求元ごとに閉じ済みの要求番号を覚える。
- **タイトル通知は累積にする**: `mcx:<世代>:<出来事を + でつないだもの>:<サムネの幅>:<高さ>:<本体の幅>:<高さ>:<連番>:<visibility>`。wry 0.58.2 の WebView2 のタイトル変更ハンドラは処理の時点の `DocumentTitle()` を読み直すため（コード読み。実機で取りこぼしは観測していない）、続けて変えた途中の値が失われうる。状態機械は出来事を種類ごとに一度だけ扱い、古い世代の通知は捨てる。
- **窓は読み込めてから出す**: サムネイルか本体が読めた時点で配置して表示する。両方とも失敗したら閉じる。
- **非アクティブ中に数え始めた待ちでは出さない**: カラム WebView は非アクティブ中も `mousemove` を受けるので、inject の `focus` には頼らない。要求は待ちを数え始めた時刻（`waitStartedAt`）を持ち、Rust は直近のアクティブ化より後のものだけを受け付ける。
- **非アクティブを観測している間は 250ms ごとに前面を確かめ直す**: 非アクティブ中にカラムの WebView が作られると、アプリへ戻っても `WindowEvent::Focused(true)` が届かず、最初の要求が 1 回拒否されることがあった（原因は、背景で作られた WebView のフォーカスの出来事で tauri-runtime-wry がフォーカス済みと扱うためと推定）。復帰から 250ms 以内に数え始めた待ちは 1 回出ない。
- **配置**: カーソルのある画面の作業領域の最大サイズ（小 40% / 中 60% / 大 80%。既定は大）以内、画素数の 2 倍（画面の拡大率を掛けた見た目の大きさで数える）以下で、縦横比を保つ。最大サイズは `MediaPreviewMaxSize::ratio()`（`settings.rs`）が割合を返し、`PlacementInput.max_size` 経由で `layout.rs` の `wanted_size` が使う。画素数の 2 倍の上限は最大サイズに依らない。最大サイズは Show の時点で `NewSession` に固定し、`Session::present()` の再配置（`Full` など）では保存済みの設定を読み直さない（表示中に設定を変えても、その拡大表示の大きさは途中で変わらない）。元のメディアの外側（右を優先）に置き、外側では元のメディアより大きくできなければ重ねてカーソルの横に置く。画面は `available_monitors` の一覧から選ぶ（`monitor_from_point` は OS ごとに座標系が違う）。

### OS ごとの表示と非アクティブ判定

| OS      | アクティブかの判定                                                                                      | 表示・非表示                                                                                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | 前面ウィンドウのプロセスが自分か（tao の `is_focused` はカラムの子 WebView にフォーカスがあると false） | Win32 の `SetWindowPos`（`SWP_NOACTIVATE`）と `ShowWindow(SW_HIDE)`。tao の `focused(false)` は初回の表示にしか効かない。拡大率の違う画面向けに 2 回指定                           |
| Linux   | `is_focused` のウィンドウ（カラムはメインにまとめる）                                                   | main スレッドで GTK を直接操作し、表示後に入力領域を空にしてマウスを通す。`resizable` にしないと resize が効かない。カーソル位置の取得は `main.rs` の `GDK_BACKEND=x11` 強制が前提 |
| macOS   | 同上                                                                                                    | tauri の `set_size` / `set_position` / `show` / `hide`。`visible_on_all_workspaces`                                                                                                |

マウス透過は、Linux 以外では生成時に `set_ignore_cursor_events(true)` を 1 回呼ぶ（失敗したらウィンドウを破棄する）。

## 実機・実 DOM で確認した事実

### 別ウィンドウ（Windows の WebView2、2026-12-05〜06、モニター 1 枚・96dpi）

inject の実装前に、カラムの CDP からコマンドを直接呼んで確認した。この確認の時点では incognito・要求元の範囲の確認・開ける URL の OS ごとの限定は入っていない。

- 生成を伴う表示でも使い回しでも、前面ウィンドウ・フォーカス・入力中の文字は変わらず、`focus` / `blur` イベントも出ない。
- 非表示で生成して `SetWindowPos` で表示したウィンドウは描画され、ページは `visibility=visible` になる。使い回しで大きさが変わる最初の 1 コマ（約 40ms 未満）は、広がった領域が未描画になることがある。
- 重ねて置いた状態で、左右のクリックとホイールは下のカラムに届き、拡大表示は動かない。タスクバーにボタンは増えない。
- 専用の data directory で pbs.twimg.com / video.twimg.com のメディアが読め、音ありで自動再生した（CDP を付けた起動で確認）。鍵アカウントの画像 1 件も Cookie の無いこの保存先で読めた。
- 最小化、メインウィンドウの移動、カラム群の横スクロール、ダイアログ表示、カラムの再読み込み、ポップアップの移動と終了、アプリ終了で、ウィンドウは残らない。
- 拡大表示ウィンドウは data directory が別で WebView2 のプロセスも別になるため、カラムの CDP からは見えないことがある。

### 拡大表示の一連の操作（Windows の release ビルド、2026-12-06、モニター 1 枚・96dpi）

- 実カーソルのホバーから表示・差し替え・閉じるまで、incognito の拡大ページで確認した。デバッグ指定の無い通常起動でも、動画は音ありで自動再生し、閉じると音が止まる（音の設定を OFF にした場合の確認は `docs/release/pre-release-checklist.md` の W-56）。
- 動画の拡大表示で元の動画を一時停止した直後に、静止したカーソルの下へ X の操作部品は出ず、拡大表示は閉じなかった（高さ 143px と 453px の動画の複数の位置）。
- 閲覧の警告で隠れたメディアには出ず、表示ボタンで解除すると祖先の `blur` が消えて出る。
- 非アクティブの間にカラムを再読み込みしても、復帰 1.3 秒後の最初のホバーで出る。
- 起動後の最初の表示はウィンドウの生成を含むため 1 秒ほど遅れる（デバッグビルドでは数秒）。以後は約 0.5 秒。
- incognito でも専用の data directory 自体は作られる（約 26MB）。閲覧したメディアの ID の一部で検索した範囲では、内容は残っていない。

### X の DOM（2026-12-05〜06、PC の Chrome と Windows の WebView2）

- 画像は `div[data-testid=tweetPhoto]` の中の、背景画像の div と兄弟の透明な `img`。引用内の画像、大きいリンクカード、再生前の動画も同じ形。
- 再生を始めた動画は `videoPlayer > videoComponent > video` に作り替わり、`<video>` の `src` は `blob:` になる（mp4 の URL は DOM に無い）。操作の帯は `videoComponent` の内側で、再生位置のバーは `[data-testid="scrubber"]`。時刻表示などの隙間があるので、帯ごと対象外にする。
- 再生前の動画は `previewInterstitial` と中央の `playButton`。引用内の小さい動画（`testCondensedMedia`）には `playButton` が無い。
- mp4 の URL の位置（fiber を上へたどる。深いもので 61 段のため上限は 80 段。一致しない `tweet` で打ち切らない）:
  - 再生前の投稿の動画: `memoizedProps.tweet.extended_entities.media[]`（31 段付近）。
  - リポスト: `tweet.retweeted_status.extended_entities` にだけある場合がある（19 件中 7 件）。
  - 引用内の動画: `tweet` の一致は 47〜61 段。
  - 再生前の `media[0].source.variants` は `tweetPhoto` より上にあるので、`media[0].poster.url` がサムネイルと一致する場合は祖先のものも使う。
- GIF は再生前はサムネイルが `tweet_video_thumb`。再生中は `video[src^=https://video.twimg.com/tweet_video/]` で、**音は無いのに `muted=false` / `volume=1`**。`loop=false` で、X が約 1 周ごとに pause → play する。
- リンクカードの画像部分は、大小とも `card.wrapper` の中の testid の無い箱（背景画像の div と兄弟の `img`）。文字の部分はその外。`card_img` は `name=orig` で大きい画像が読める。
- 写真を開いた画面の表示中の画像は `[data-testid="swipe-to-dismiss"]` の内側で、周りの投稿のメディアはその外の `tweetPhoto`。
- プロフィールの「メディア」タブの画像表示は `data-testid` が無く、`li[role=listitem] … a[role=link][href$=/photo/N]` の内側。
- 閲覧の警告で隠れたメディアは、`article` の中で、計算済みの `filter` が `blur(30px)` の div（内側にメディア）と、重ね表示の div（警告文と表示ボタン）が兄弟になる。判定は「箱の祖先（`article` まで）に `blur(` があるか」。画像ぼかし（`blur_image`）の `blur` は箱の内側に付くので当たらない。fiber の `mediaVisibilityResults` は解除後も残る可能性があるので使わない。
- 動画を `pause()` した後は、動画の自動再生停止の ON / OFF とも 5 秒間は X に再生し直されず、`play()` で再開できた。

## 未確認

- **Linux**: CI（ubuntu）で Rust のビルド・clippy・テストが通ることまで。実機での表示、フォーカスを奪わないこと、マウス透過は未確認。ウィンドウマネージャがフォーカスの変化でメインウィンドウの移動・サイズ変更を出すと、拡大表示が閉じる可能性がある。
- **macOS**: コンパイルも実機も未確認。拡大率の違う画面では、元のメディアの位置の計算（カーソル位置は主画面の拡大率、CSS px はそのウィンドウの拡大率）がずれる可能性がある。
- Windows: 拡大率 125% / 150% と、拡大率の違う複数モニターでの配置と要求元の範囲の判定（デバッグログの `show requested: cursor=… source_area=…` で比べる）。incognito の保存先から鍵アカウントのメディアが読めること。
- X の DOM: 写真や動画を開いた画面の動画、リンクカードの動画、右クリックメニューが閉じると DOM から消えること（コード上は `.remove()`）。X が自然に自動再生している無音の動画の上での拡大表示（確認は再生ボタンとミュートの操作で用意した動画）。

## 落とし穴（変更するときに守ること）

- ラベル `media-preview` を capability の `windows` / `webviews` に一致させない。ワイルドカードを足すときも同じ。
- Windows で Win32 により表示した後は、tao のウィンドウ状態を変える API（`show` / `hide` / `set_ignore_cursor_events` / `set_always_on_top` / `set_focusable` など）を呼ばない。tao は非表示と認識しているので隠される。
- Linux で未表示（未 realize）のウィンドウに tao の `set_ignore_cursor_events` を呼ばない。panic し、release は `panic = "abort"` なのでアプリが落ちる。
- 要求元になれる WebView の形（子 WebView かウィンドウか）を増やしたら、`source_area::observe` が正しい範囲を返すことを確かめる。範囲が違うと拡大表示は出ない。
- Linux の拡大表示ウィンドウに `incognito` を使わない。削除する保存先は `cache::is_removable` の判定を通るものだけにする。
- 非表示のまま使い回すウィンドウなので、メインウィンドウの終了時に `destroy` する（`lib.rs` の `windows_to_close_on_main_exit`）。終了中は作り直さない（`MediaPreviewHandle::begin_exit`）。
- builder には `on_new_window` と `disable_drag_drop_handler` を付ける（`commands/webview/mod.rs` の契約テストが `window.rs` も検査する）。ページの移動は拡大ページ自身だけ許可する。
- カラムの作成・削除・配置変更の経路を増やしたら `media_preview::source_gone` / `source_bounds` を呼ぶ。
- `media_preview_target.ts` / `media_preview_source.ts` / `media_preview_video_hold.ts` と `media_preview.ts` の変更は Android の長押しにも効く。PC だけ・Android だけの条件は `allowPlaying` のように呼び出し側から指定し、両方のテストを通す。
- inject の `media_preview_*.ts` を import してよいのは `media_preview` エントリの配下だけ（2 つ以上のエントリから import すると Rollup が共有チャンクに分け、`include_str!` の連結が壊れる）。トップレベル名には `mcxPreview` / `McxPreview` / `MCX_PREVIEW_` の接頭辞を付ける（`function` の重複は黙って上書きされる。`inject_concat.contract.test.ts` が検査する）。`media_preview_page.ts` は何も import しない。
- カラムに埋め込む設定を増やすときは `columnBuildSignature` にも足す。逆に、`show_media_preview` のたびに Rust が読む設定（`mediaPreviewEnabled` の OFF と `mediaPreviewMaxSize`、`mediaPreviewWhileInactive`、`mediaPreviewSound`）は起動スクリプトに埋め込まず、署名にも足さない（足すと、変えるたびにカラムが無駄に作り直される）。
- 最大サイズの割合（小 40% / 中 60% / 大 80%）は Rust の `MediaPreviewMaxSize::ratio()`（`src-tauri/src/commands/settings.rs`）と TS の `src/lib/mediaPreviewMaxSize.ts`（`MEDIA_PREVIEW_MAX_SIZE_PERCENT`）の 2 か所にあり、ずれを検出する契約テストは無い。割合を変えるときは Rust と TS の両方を揃え、辞書（`src/locales/{ja,en}/settings.json` の `general.mediaPreview.maxSize`）の割合の表示（`{{percent}}` に TS の値を入れている）と、ユーザーガイド・このノートの数値も確かめる。
- 最大サイズは PC のホバーの拡大表示にだけ効く。Android の拡大表示と、クリックで開くポップアップウィンドウの大きさは変わらない（設定画面の説明文もそう書いてあるので、対象を広げるときは辞書の文言も直す）。

## 待ち中スピナー

ホバーしてから拡大表示を要求するまでの 0.5 秒の間だけ、カーソルの右下（右 16px・下 16px、20px 角。画面からはみ出すときは収める）にスピナーを出す。実装は `media_preview_spinner.ts`（位置の純粋関数と表示の出し入れ）と `media_preview_desktop.ts` の `syncSpinner`。

- 状態機械（`media_preview_hover_logic.ts`）は変更しない。待ち中かどうかは `hover.pendingKey` が非 null かで決める。
- `dispatch` の末尾でまとめて判断する。`pendingKey` が null なら消し、`startTimer` が出ていれば現在の `clientX/Y` へ出す／移す。数え直しは cancel → start の順で出るため、アクション単位で出し入れすると一瞬消えてしまう。`show` や `invalidate` で待ちが終わる場合も同じ判断で消える。5px 以内の移動は `startTimer` が出ないので位置も変わらない。
- 位置は `screenX/Y` ではなく `clientX/Y`（`position: fixed` のため）。要素は 1 つを `document.documentElement` 直下に置いて使い回し、位置は `left` / `top`（px、`position: fixed`）で指定する（他要素のレイアウトに影響しない）。**位置を `transform`（`translate`）で指定してはならない**: 回転に使う個別プロパティ `rotate` は `transform` より外側に合成されるため、平行移動後の要素が元位置（0,0）の中心まわりを公転し、カーソルから離れて動いてしまう。CSS 側にも `transform` / `translate` を入れない（テストが文字列で検査する）。`pointer-events: none`。`prefers-reduced-motion: reduce` では回転しない。`dispose()` で要素とスタイルを除去する。
- 本体が拡大表示を拒否する場合（直前の表示から 300ms 以内など）は、待ちの間だけスピナーが出て何も起きる。既知の許容で、拒否を先読みしない。
