# Compose・ポップアップ・TopBar・ウィンドウ永続化 開発ノート

投稿ポップアップ、アカウントセッション切り替え、TopBar、ウィンドウ位置永続化に関する実装時の設計判断・落とし穴を記録する。

以前はサイドバーだったが、TopBar（`src/components/TopBar/`）に置き換えられている。

## Tauri ウィンドウの close() と destroy()（常駐ウィンドウの破棄）

`WebviewWindow::close()` は `CloseRequested` を発火してから閉じるため、`prevent_close()` + `hide()` で閉じる操作を握っている常駐ウィンドウ（例: 常駐コンポーズ `compose-`）には効かず、破棄したつもりが非表示にすり替わる。

- プログラムから確実に破棄する経路（置換・失敗時フォールバック・アプリ終了）は `destroy()` を使うこと。
- `prevent_close` を使う常駐ウィンドウを新設したら、`src-tauri/src/lib.rs` のメインウィンドウ `CloseRequested` ハンドラ（`on_main_window_close_requested`）に明示 `destroy()` を必ず追加すること。忘れると不可視ウィンドウが残りアプリプロセスが終了しなくなる。
- ポップアップ（`popup-`）は `prevent_close` を使わない独立 `WebviewWindow` のため `close()` で閉じる（`destroy()` は不要）。メイン終了時の後始末は純粋関数 `windows_to_close_on_main_exit`（`src-tauri/src/lib.rs`）で決める。コンポーズは全 OS で destroy、ポップアップは全デスクトップ OS で close、拡張機能ページ（`extension-`）とアカウント追加・再認証（`add-account-`）も同じく close、カラムは Linux のみ close（Windows/macOS は子 WebView）。
- 公式設定ポップアップの閉鎖通知の誤発火を防ぐため、追跡解除（`official_settings_popup_label = None`）はポップアップを閉じる前に行うこと（契約テストあり）。

## 投稿ウィンドウの二重生成の防止

「使い回すか作り直すかの判定」から「登録」までの間、`AppState::lock_compose_creation` を持ち続ける。`AppState.compose` のロックは生成中に放す必要があり（持ったままだと、メインスレッドの同期コマンドと互いに待つ）、それだけでは重なった操作が両方とも「常駐なし」と判定して 2 つ作る。アカウント切替も同じロックを取り、待っている間に自分が常駐でなくなっていれば作らずに断る。ウィンドウの生成はメインスレッドの処理を待つので、**メインスレッドでこのロックを取らないこと**。

## ウィンドウ位置・サイズ永続化

- 実際に起きた事故と教訓: 当初案は `settings["globalSettings"]["windowBounds"]` のみを書き換える JSON 直接パッチ方式（他フィールド非破壊）だったが、実装過程で `AppSettingsData` 構造体に一度デシリアライズしてから再シリアライズする read-modify-write 方式に変わった。これが「フロント側の非同期 `saveSettings` 完了前にウィンドウを閉じると、直前のカラム設定（customCSS・NGワードなど）が古いスナップショットで上書き消失する」という実バグを引き起こしている（修正コミット: ウィンドウ終了時の `windowBounds` 保存を他フィールド非破壊にする対応）。
  - **教訓**: `CloseRequested` ハンドラで設定を保存する処理は、フロント側の非同期保存とレース条件になり得るため、対象フィールドのみを触るピンポイント更新（`merge_window_bounds` のような純粋関数）にすること。構造体経由のフル書き戻しは、他プロセス・他タイミングの書き込みと競合して危険。
- 起動時のウィンドウ位置復元は `available_monitors()` と照合し、保存位置がどのモニター矩形にも収まっていなければ位置復元をスキップする（マルチモニター構成を解除したときに画面外へ飛ぶのを防ぐため）。サイズは `max(600, ...)` / `max(400, ...)` で最小値をクランプする。

- 保存するのは、メインウィンドウの `CloseRequested`・`relaunch_app`・更新のインストール前（`save_window_state`）の3か所。再起動と更新は `CloseRequested` を通らない。Windows の更新は、updater プラグインがインストーラの起動直後に `std::process::exit(0)` するため `relaunch_app` にも到達しない。
  - ポップアップの記憶は終了時の処理（`record_on_main_exit`）を使い、「終了中」の印が立つ。`save_window_state` は更新が失敗して使い続ける場合に備えて印を戻す。
  - `save_window_state` は、ダウンロードとインストールの間に呼ぶ（`updater.ts` が `download()` と `install()` を分けている理由）。`downloadAndInstall()` の前に呼ぶと、ダウンロード中に動かした位置が残らない。

### inner / outer の使い分け（再起動で枠分大きくなる問題）

- Tauri の `set_size` は内側（クライアント領域）サイズを設定し、`set_position` は外側左上基準。保存は「サイズ=`inner_size()`、位置=`outer_position()`」で対にする。`outer_size()` を保存すると復元のたびに枠分（Windows で約 16x39px）大きくなる。
- 最小化中（Windows は位置が -32000 付近）の終了では保存しない（前回の保存値を維持する）。保存値の決定と復元サイズの計算は純粋関数 `window_bounds_to_save` / `restored_inner_size`（`src-tauri/src/lib.rs`）に切り出し、`save_window_bounds` が `outer_size()` に戻っていないことは契約テストで固定している。
- 修正前の保存値（枠込みサイズ）は 1 回だけ枠分大きく復元され、次回終了時に内側サイズで保存し直されて収束する。このため移行処理は入れていない。最大化状態の保存・復元は未対応（スコープ外）。

## ポップアップ（投稿・アカウントセッション切り替え）

- Tauri v2 の `WebviewWindow` は作成後に `data_directory` を変更できない。そのためポップアップのアカウント（セッション）切り替えは「現在ウィンドウを `close()` → 同位置・同サイズで新ウィンドウを再作成」という設計になっている。同種のセッション切り替え UI を今後作る際は必ずこの制約に当たる。
- 切替で引き継ぐ位置とサイズも「サイズ=`inner_size()`、位置=`outer_position()`」で控え、復元と同じ `apply_restored`（物理 px）で適用する。`outer_size()` を控えると切替のたびに枠分大きくなり、画面の下端を超えると位置もウィンドウマネージャーに押し戻されてずれる。
- **切替後に `target_href`（読み込み後に自動でクリックするリンク）を渡すのは、写真・動画のページだけ。** 投稿の個別ページなどにはページ自身へのリンク（投稿時刻）があり、現在の URL をそのまま渡すと「クリック → 読み込み → クリック」を約 0.4 秒ごとに繰り返す。
- ツールバー高さ（40px）は inject 側の定数（`popup_toolbar.ts` の `TOOLBAR_HEIGHT`）と、コンポーズウィンドウの高さ（`compose.rs` の `COMPOSE_WINDOW_HEIGHT` = コンテンツ 540px + ツールバー 40px）の**両方にマジックナンバーとして重複**している。ツールバー高さを変更する場合は両方を同期する必要があり、キーボードショートカット追加時の複数箇所同期と同種のデグレしやすいポイント。`popup_toolbar_space.ts` は高さを定数で持たず、`window.__mcxReserveToolbarSpace(toolbar, TOOLBAR_HEIGHT, addEndSpace)` の引数で受け取るので、重複箇所は増えていない。
- ツールバーは inject スクリプト（`popup_toolbar.ts`）が DOM の下端に `position: fixed; bottom: 0; z-index: 99999` で注入する方式。これは同一 WebView 内への注入なので z-index が機能する。親子 WebView 間で z-index が機能しない（`CLAUDE.md` 記載）話とは別の話であり、混同しないこと。

### 画像・動画のポップアップの使い回し（Linux のみ、`popup_keep.rs` / `popup_reuse.ts`）

**理由**: 開くたびに X のページ全体を読み込み直すため、Linux では画像の表示まで中央値 約 3.7 秒、動画の再生開始まで 約 7〜9 秒かかっていた。画像の取得は速く、残りは窓の起動（1.2〜1.8 秒）と X の画面の組み立てだった。閉じたものを隠して 1 つだけ保持し、ページ内の移動で使い回すと、画像は中央値 約 1.3 秒、動画は 約 1.1 秒になった（8 カラム、リリースビルド）。

**流れ**: 閉じる操作（×・Esc・終了ボタン）はすべて `CloseRequested` を通る。そこで `prevent_close` して隠し、ページの `onHidden()` に保持できるかを尋ねる。「できる」と答えたものだけを次に使う。「読み込み中」と答えたものには、終わるまで 0.5 秒ごとに尋ね直す。20 秒で決まらないもの（読み込みが進まない・異常終了）と、10 分使われないものは破棄する。

**ルール**:

- 保持している窓を破棄するときは `destroy()` を使う。`close()` は保持に戻る。わざと閉じたいとき（アカウント切替）は、先に `popup_keep::forget` を呼べば `close()` で閉じる。メイン終了時は `begin_exit` の後に `close()` する。どちらも漏れると見えない窓が残り、プロセスが終わらず二重起動の検出に掛かって起動できなくなる。
- 起動スクリプトの値（アカウント一覧・Esc・言語・拡大表示など）は作ったときのまま変えられない。設定の保存を契機に破棄するのではなく、使う時点で起動スクリプトのハッシュを比べ、違えば作り直す。**起動スクリプトに開くたびに変わる値を足すと、毎回不一致になって使い回せなくなる**（移動先の `target_href` は除いて比べている）。
- 再読み込みすると起動スクリプトが最初の `target_href` に戻るため、ページは直近の対象を `sessionStorage` に持つ。空文字列は隠している間の印で、X が自分で読み込み直しても再生させない。
- 読み込み中に閉じたものを保持しないと、画像をさっと見て閉じる使い方では毎回新しく開くことになり、使い回しがほとんど効かない（読み込みの完了は開いてから数秒〜11 秒後）。隠したまま読み込みを続けさせ、その間は新しく開く。
- `onHidden()` は何度も呼ばれる。繰り返しても同じ結果になるように保つ。
- 隠れたウィンドウでは `requestAnimationFrame` が止まる。表示の監視はタイマーで行う。
- 最大化したまま閉じた窓は、隠した時点で最大化かどうかを読めなくなり、表示した後に解除が終わって位置が画面の端へ戻る。表示の 200ms 後に必ず位置を当て直す。
- 「表示された」の判定は、ビューアの画面内にある大きい画像・動画が、切り替え前と要素か `src` で異なること。画面外（カルーセルの隣）も控えると、隣の写真へ切り替えたときに表示を検出できず、10 秒後に読み込み直してしまう。

**採らなかった案**: アカウントごとに 1 つ保持する（1 つ 約 270〜290MB のメモリを使うため）。起動時に隠して用意しておく（起動時の負荷と常時のメモリが増えるため）。Linux 以外での使い回し（遅さを実測していないため）。

### 下部バー分の領域確保（`popup_toolbar_space.ts`）

バーはページに**重ねて**描画するため、そのままだとページの下端に固定された操作部品がバーの裏に隠れる。`popup_toolbar.ts` はバーを表示した直後に `window.__mcxReserveToolbarSpace`（`popup_toolbar_space.ts` が公開）を呼び、下端の領域を空ける（バーを表示しないページは何も変えない）。`build_popup_init_script` では `popup_toolbar` より前に連結する（Rust のテストで順序を検証）。実測結果は [inject-ipc-shortcuts-notes.md](inject-ipc-shortcuts-notes.md) の「ポップアップ下部バーの領域確保」を参照。

**印と判定条件**: 対象要素に属性 `data-mcx-toolbar-space` を付け、専用の `<style>` の `!important` で持ち上げる。表の「下端付近」「上端付近」は、computed の `bottom` / `top` が 0px 以上、バーの高さ（40px）未満であること。

| 印       | 条件                                                           | 適用する指定                                    |
| -------- | -------------------------------------------------------------- | ----------------------------------------------- |
| `full`   | `position: fixed` で、`bottom` が下端付近かつ `top` が上端付近 | `bottom: 40px`、`max-height: calc(100% - 40px)` |
| `bottom` | `fixed` または `sticky` で、`bottom` が下端付近（上記以外）    | `bottom: 40px`                                  |

対象外は、`html` / `body`（スクロールロックで全高の固定表示になることがある）、バー自身とその子孫、`offsetParent` を持つ `fixed`（ビューポート以外が基準）。`bottom` の指定値が `auto` の要素は `bottom` の印を付けない。`fixed` の `bottom: auto` は `getComputedStyle` だと実寸の px になるため、`computedStyleMap()` の指定値で見分ける（この確認は `full` の判定より後）。

**`sticky` の基準はスクロール領域**: `sticky` の `bottom` は画面ではなく、最も近いスクロール領域の下端が基準になる。`html` / `body` より内側にスクロール領域がある `sticky` は、その領域の下端がバーの上端より下にあるときだけ `bottom` の印を付ける。一律に持ち上げると、X の投稿ダイアログ（内側のスクロール領域の下端に `sticky` のボタン行がある）で、ボタン行が入力欄に重なって入力できなくなる（2026-12-23、Windows の投稿ウィンドウで実測。領域の下端 202px、バーの上端 540px）。表示倍率による端数のため、差が 1px 未満なら同じ位置とみなす。

**再判定**: `MutationObserver`（要素の追加、`class` / `style` 属性）、`transitionend` / `animationend`、`resize` をきっかけに、`requestAnimationFrame` で 1 フレームにまとめて判定し直す。`html` / `body` の属性変化と `resize` は全要素を見る。印が付いた要素の再判定は次の順で行う。

1. `scrollTop` / `scrollLeft` を控える（印を外す間に要素の高さが伸びると、末尾まで送ったスクロールが戻されるため）。
2. 測定用属性 `data-mcx-toolbar-measuring` を付ける。この間は `transition-duration` / `transition-delay` を `0s`、`scroll-behavior` を `auto` にする。印の着脱で遷移が始まらないようにするためで、`transition: none` にしないのは実行中のアニメーションを打ち切ってしまうため。
3. 印を外して判定し直す（付いたままだと computed が持ち上げ後の値になる）。
4. `getComputedStyle` を読んでスタイルを確定させ、スクロール位置を戻してから、測定用属性を外す。

**末尾の余白**: X 以外のホストでは、通常の流れの末尾がバーに隠れないよう `body::after`（高さ 40px のブロック）を足す。サイト自身の `body` の padding は上書きしない。X（`x.com` / `twitter.com` とサブドメイン）では足さない。X は `body` がビューポート高に固定されていて余白が末尾の表示に効かず、投稿ウィンドウや設定に 40px の余分なスクロールを増やすだけだったため（実測は [inject-ipc-shortcuts-notes.md](inject-ipc-shortcuts-notes.md)）。ホストの判定は `popup_toolbar.ts` の `isXHostname` で行い、第 3 引数 `addEndSpace` で渡す（inject はファイル間で import できないため、判定を `popup_toolbar_space.ts` に複製しない）。`html { scroll-padding-bottom: 40px }` と下端固定要素の持ち上げは、どのホストでも行う。

**表示領域を物理的に分ける方式（バーを別 WebView にする）を採らなかった理由**: バーの機能は X ページの React fiber（動画の情報）・IndexedDB（公式設定）・`location` を必要とするため、別 WebView からは直接使えない。加えて Linux・Android はウィンドウ／View の構成の作り替えが大きい。

**既知の限界**:

- `bottom` が `auto`（上端基準で下端付近に置いた部品）や、`bottom` が負の部品は持ち上げない。`offsetParent` を持つ `fixed`、Shadow DOM / iframe の中も対象外。
- CSS ルールの追加だけ、`class` / `style` 以外の属性の変化、祖先の `class` / `style` の変化で印の無い子孫の配置が変わる場合は、他のきっかけが来るまで再判定しない。
- `computedStyleMap()` が無い WebView では `bottom: auto` を見分けられず、下端付近の要素に `bottom` の印を付けうる（macOS / Linux では未確認）。
- X 以外の画面ぴったりのページには 40px の余分なスクロールが増える。
- X のページには末尾の余白を足さないため、X でも `body` が伸びる通常の流れのページは、末尾の 40px に部品があるとバーの裏に残りうる。実測した `/ja/tos` はもともとの下余白があり、末尾まで送っても最下部の文字（下端 1266px）はバー（上端 1274px）より上だった。

## 投稿ウィンドウ（投稿欄だけの表示と自動で閉じる動き）

TopBar の「ツイート」で開く常駐ウィンドウ（`compose-`）の設計判断。X の画面の実測は [inject-ipc-shortcuts-notes.md](inject-ipc-shortcuts-notes.md) の「投稿まわりの実測」を参照。

### ホームの投稿欄を使う（PC のみ）

- PC は `https://x.com/home` のインライン投稿欄を表示する。投稿してもページが移らないので、投稿後もそのまま次を書ける。
- Android は従来の `/compose/post` と `compose_only.ts` のままにする（Android の投稿画面と投稿カラムは変えない方針）。PC は別の inject（`compose_dom.ts` / `compose_spotlight.ts` / `compose_window.ts`）にして、Rust が OS で出し分ける。
- 再表示では、表示中のページが「投稿欄のページ」（`x.com` の `/home`、`/compose` 配下、`/i/foundmedia` 配下）なら読み込み直さない（連投・予約・GIF の選択の途中の書きかけを守る）。判定は `compose_dom.ts` の `isComposerPath` と `compose.rs` の `is_composer_page_url` の 2 か所にあるので揃える。それ以外のページ（投稿の詳細など）ならホームへ移る。ウィンドウ内で投稿欄以外のページにいる間は、そのまま表示して下部バーに「投稿欄に戻る」ボタンを出す。
- 内側の大きさの下限は 540x480。X は幅 512px 未満でインライン投稿欄を表示しない。高さは予約の日時の画面（高さ約 395px）が収まる大きさ。

### ページとして開く付属の画面

旧い画面は幅 600 では連続投稿・予約（`/compose` 配下）と GIF（`/i/foundmedia/search`）をダイアログではなくページとして開く（`[role=dialog]` が無い。幅が広いとダイアログになる）。`/home` 以外の投稿欄のページは次のように扱う。

- 付属の画面が開いている状態にする（Esc でウィンドウを閉じず、投稿欄へ自動でフォーカスしない）。
- 投稿欄が無いページ（GIF、予約の日時）は、隠した印を外してページ全体を見せる。投稿欄が裏に表示されている場合（ダイアログで開いたとき）は隠したままにする。
- 連続投稿のページは欄が複数あるので、ダイアログが無いときは `main` の中の表示中の欄をすべて見て空かどうかを判定する。
- 下部バーの「動画をダウンロード」は投稿欄のページでは出さない（裏に隠したタイムラインの動画に反応するため）。

### 下部バーは常に残す（PC のみ）

- X が未ログインのトップページ（`/`）へ移るとページ全体を作り直し、`body` の子がいったん 0 個になって下部バーも消える（2026-12-26、WebView2、新しい画面）。アカウント切替・ピン・「投稿欄に戻る」が使えなくなるため、投稿ウィンドウでは外れた下部バーを**同じ要素のまま**付け直す（`compose_toolbar_keeper.ts`。余白のスタイルは `popup_toolbar_space.ts` が付け直す）。`body` ごと差し替わっても気付けるよう、`dom_observer.ts` のハブではなく `document` を監視する。

### 隠す範囲の決め方

- 投稿欄から `<body>` まで上り、各階層で経路外の兄弟を隠す。残す範囲の特定はタイムラインのセルに依存させない（投稿が 0 件・読み込み失敗でも投稿欄だけにするため）。セルがあればその兄弟の階層、無ければタイムライン・タブ・メニュー・サイドバーを含まない範囲まで広げる。
- **`<body>` 直下の兄弟と旧 DOM の `#layers` は、中身を見ずに入れ物ごと残す。** 通知・絵文字・GIF・入力候補・ダイアログは後から中身が入るため、入れ物を隠すと開いた瞬間の位置計算とフォーカスが壊れる。例外として、`main` を含む枝、DM・Grok のドックと引き出し、このアプリの inject が `<body>` 直下に足す要素（下部バーは除く。一覧は `compose_spotlight.ts` の `APP_ELEMENT_IDS`）は隠す。**`<body>` 直下に要素を足す inject を増やしたら、この一覧にも足すこと。**
- 投稿ウィンドウでは、投稿欄が無くても投稿ボタン（FAB）を押さない（投稿カラムは従来どおり押して `/compose/post` へ移る）。
- 読み込み中はホーム画面全体が一瞬見えないように、下部バー以外を覆う。覆いは `visibility: hidden` にする（`display: none` だとレイアウトが無くなり、投稿欄を「表示中」と判定できない）。投稿欄が見つからないまま 10 秒たったら覆いを外す（覆い続けると X の画面を操作できないため）。
- **投稿ウィンドウは DOM の変化を次の描画の前に反映する**（`requestAnimationFrame` で 1 フレームに 1 回）。X は投稿欄だけの表示になった後にも部品を作り直し、作り直した要素には隠す印が無いため、250ms の間隔で適用すると隠すべきものが 0.1〜0.2 秒見えた（WebView2、新旧の画面で 6 回中 5 回）。投稿カラムは X の描画が続く中で常時動くため、250ms の間隔のままにする。

### 自動で閉じる判定

- **合図は X 自身が送る投稿・予約投稿の通信が終わったことだけ**（`compose_autoclose_logic.ts` の `COMPOSE_SEND_NAMES`。fetch と XHR の両方を観測する）。成功・失敗・中断は区別せず、応答のステータス・ヘッダー・本文は読まない。
- 最後の送信が終わった 1 秒後に、その時点のピンと投稿欄の状態で決める。ピンがオフで投稿欄が空（本文が無く、投稿ボタンが押せない）のときだけ閉じる。待つのは、完了の通知を見せ、送信直後の状態を「空」と取り違えないため。
- ステータスを使わないのは、重複投稿のような失敗でも HTTP 200 が返り（実測）、本文を読んで判定すると X の内部仕様に踏み込むため。失敗したときは本文や添付が投稿欄に残るので、画面の状態で分かる。
- **投稿用のダイアログが開いていれば、ダイアログの中の欄で判定する。** ダイアログを開くと本文がそちらへ移り、裏のインライン欄は空になる。
- 状態を確かめられないとき（投稿欄やボタンが見つからない、投稿欄のページではない）は閉じない。
- 送信中や 1 秒の待ちの間に手動で閉じたら、予定を取り消し、次の送信まで自動で閉じない。非表示中はタイマーが遅れて発火しうるため、取り消しに加えて抑止する。非表示は `visibilitychange` に頼らず、Rust の `hide_compose_window` がページの `__mcxComposeOnHidden` を呼んで知らせる（× と閉じる操作はどちらもこの関数を通す。契約テストあり）。
- 不採用にした案:
  - 完了の通知の文言やリンクで成否を判定する: 文言は表示言語に依存し、通知の構造も新旧の画面で違う。
  - 投稿ボタンのクリックを合図にする: Ctrl+Enter での送信と、新旧の画面で違うボタンに個別に対応する必要がある。

### ピンの保存

- **保存するのはメインウィンドウだけ**（`globalSettings.composeKeepOpen`）。`save_settings` は `appSettings` を丸ごと置き換えるため、Rust が直接書くと次の保存で消える。
- Rust（`compose_pin.rs`）は中継と現在値の写しだけを持つ。投稿ウィンドウは `set_compose_keep_open` でメインウィンドウへ要求し、メインウィンドウは値が変わるたびに `sync_compose_keep_open` で届ける（設定の適用と復元も同じ経路）。起動スクリプトの値は作成時のまま残るので、ページは読み込みのたびに `get_compose_keep_open` で問い合わせる。
- コマンドは同期関数にしている（続けて押したときの順序を入れ替えないため）。
- 設定画面を開いている間にピンが押されたら、下書きの初期値と現在値の両方をこのキーだけ追従させる（未適用の変更にせず、他の未適用の変更は残す）。

### Esc

投稿ウィンドウの Esc は `compose_window.ts` が `window` の **キャプチャ段階** で受け持ち、下部バーの Esc 処理（`popup_toolbar.ts`）は投稿ウィンドウでは何もしない。

- 閉じる条件は「Esc で閉じる」がオン、付属の画面が開いていない、日本語の変換中でない（`isComposing`、keyCode 229）。
- 閉じるときは `stopImmediatePropagation` と `preventDefault` で X に渡さない（キーを離した操作も同じ）。渡すと、本文があるときに X が「ポストを破棄しますか？」を開き、開き直すと「破棄」にフォーカスした確認が残って書きかけを失いやすい。起動スクリプトは document-start で動くので、X のリスナーより先に登録される。
- 閉じないときは X にそのまま渡し、X が付属の画面を閉じられるようにする。

### 既知の限界

- X が送信の通信名を変えると、ピンがオフでも自動で閉じなくなる（投稿には影響しない）。
- 有料プランの長文投稿の通信名は未確認。違う名前なら閉じずに残る。
- 隠したタイムラインの読み込みは続く。

## TopBar

- TopBar は `position: fixed` ではなく通常の React レイアウト内に描画される要素で、旧サイドバーのように x 座標へ手動でオフセットを加算する必要はない。折りたたみ/展開時の高さは `calculateGridBounds` の `topBarHeight` オプション経由で各カラムの `bounds.y` に加算される。
- TopBar の開閉に対するカラム WebView の再配置は、`useColumnWebviewEvacuation.ts` の `useLayoutEffect`（`topBarExpanded` の変化を検知）で行う。`recalculateAllBounds()` は DOM の `containerRef.clientHeight` を読むため、React が TopBar の高さ変化を DOM に反映した直後・描画前に呼ぶ必要があり、`useLayoutEffect` はこの条件を満たす。以前は旧サイドバーの幅アニメーション（200ms）待ちの名残で `setTimeout(..., 220)` で遅延していたが、TopBar には高さのアニメーションが無く、その間 WebView が古い位置に残って 2 段目が WebView の裏に隠れるため廃止した。
- この effect には次の2つのガードがある。
  - **前回値比較（`prevTopBarExpandedRef`）**: 値が変わったときだけ実行する。初回マウント時は起動時の復元（`restoreColumns`）に任せる。`src/main.tsx` は `<React.StrictMode>` を使っており、開発時は effect が二重実行されるため、「初回だけスキップ」のフラグ方式にするとずれる。
  - **ダイアログ表示中のスキップ（`anyDialogOpen`）**: WebView を画面外に退避している間は再配置しない。閉じたときの復元が、その時点の最新の `topBarExpanded` で正しい位置に戻す。
- 同種のレイアウト変更（DOM の寸法に依存して WebView を再配置するもの）を追加する場合は、固定時間の `setTimeout` ではなく、状態の変化を `useLayoutEffect` で検知する方式を踏襲すること。実際に CSS transition を伴うレイアウト変更を新設する場合に限り、transition の完了（`transitionend` 等）を待ってから `recalculateAllBounds()` を呼ぶこと。
- `defaultAccountId`（投稿ボタン＝TopBar の「ツイート」ボタン）が指すアカウントが削除済み・未設定の場合は、先頭のアカウント（`accounts[0]`）にフォールバックする設計（`usePopupWindowHandlers.ts` の `resolveAccount`、`AppPrimaryDialogs.tsx` の `linkPopupDefaultAccountId` でも同じ）。「デフォルト◯◯」系の設定を追加する際の定番のエッジケース処理として参考になる。

TopBar のカラム並び替え（dnd-kit によるドラッグ）の詳細は [topbar-column-reorder-notes.md](topbar-column-reorder-notes.md) を参照。

## ポップアップの位置とサイズの復元（設定 `popupWindowBoundsMode`）

- 設定は `fixed`（既定。従来の `get_popup_bounds` の経路を一切変えない）と `restore`。未知値は `fixed` に寄せて読み、`AppSettingsData` 全体の読み込みを失敗させない（`MediaPreviewMaxSize` と同じ寛容な読み込み）。
- 記憶値は `settings.json` のトップレベルキー `popupWindowBounds`（物理 px。外側左上と内側サイズ）。`appSettings` の外に置く理由: `save_settings` は `appSettings` 全体を型経由で置換するため、`globalSettings` に置くとフロントの保存で消える。Rust だけが読み書きし、バックアップ（`appSettings` 単位）の対象外・復元で不変。
- 記憶は `CloseRequested`（`close()` 経由のセッション切替・Esc を含む）で、閉じる時点のモードを読んで行う。最小化・最大化・全画面では記憶しない。アプリ終了時は最後にフォーカスしたポップアップ 1 つだけを先に記憶し、終了中フラグで個々の閉鎖での上書きを止める。
- 復元は `visible(false)` で作成 → `set_position(Physical)` → `set_size(Physical)` → `show()`（builder の論理値だと混在 DPI でずれるため）。画面外判定は `window_geometry::is_on_any_monitor`（メインウィンドウの復元と共通）、下限 400x300 論理 px は記憶位置のモニターの倍率で換算する。
- 保存の書き手が増えるため、`save_store_atomically` は写しの取得を `SAVE_LOCK` の内側で行う（`settings-file-crash-safety-notes.md`）。
