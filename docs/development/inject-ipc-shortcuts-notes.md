# inject ビルド・IPC定数・キーボードショートカット 開発ノート

inject スクリプトの TypeScript ビルド化、ログプラグイン、IPC 定数、キーボードショートカットに関する実装時の設計判断・落とし穴を記録する。

## X 実 DOM への依存と検証ルール

inject スクリプトは X(twitter.com) の実 DOM 構造に依存する。X の DOM はセレクタ・React 内部構造とも変更されやすく、ユニットテスト（jsdom の合成 DOM）だけでは実際の挙動を保証できない。**inject スクリプトを新規作成・DOM 依存ロジックを変更する場合は、実 DOM を調査・検証してから完了とすること**（承認ありモードでは要否をユーザーに確認し、自律検証モードでは確認せず実施する。手順は `.claude/skills/inject-script-dev`「実DOM検証の必須確認」）。（例: 引用の入れ物が `data-slot="embedded-tweet-frame"` を持ち、自分の ID を指す `aria-labelledby` を持つため通知カードと区別できない、といった事実は実 DOM 調査でしか判明しない）

## X の画面刷新（2026-12）と共有ハブ `x_dom.ts`（`window.__mcxXDom`）

2026-12 に X の Web が全面刷新され、inject の要素特定がほぼ全滅した。刷新で消えたもの・変わったものは次のとおり。

- `data-testid` がほぼ全廃された。
- `header[role=banner]`、`#layers`、`time` 要素が無くなった。
- `article[role=article]` は `div[role=article][data-href] > article[role=none]` になった。
- `main` から role が無くなった。
- タブは `[role=tab]` になった。ホームは `button`、通知は `a`。
- セルは `section ul > li[data-index]` になった（仮想リスト）。

**X は新旧の画面を切り替えながら配信する**（2026-12-20、同じ Android エミュレータで、アプリの再起動前は新 DOM、再起動後は刷新前の DOM（`data-testid` あり）が配信された）。そのため旧セレクタは消さずに併用する。新旧の差は **共有ハブ `x_dom.ts` に閉じ込める**。各 inject は X の要素特定をハブ経由で行い、旧 DOM のセレクタも代替として残す（段階的な配信や巻き戻しに備えるため）。

ハブの連結と使い方:

- ハブは `dom_observer` → 言語 → `i18n` の直後に、カラムとポップアップの両方へ連結する（`mod.rs` の `X_DOM_HUB`）。`minimal_injection` には入れない。
- エントリ間で共有する判定は、ES import ではなくハブに置く（共有チャンクで連結が壊れるため。前節の制約）。
- テストでハブを読むときは `delete window.__mcxXDom` と `vi.resetModules()` の後に `import "./x_dom"` する（`x_dom.test.ts` の `loadHub`）。fixture は `x_dom_test_dom.ts`。
- タブ（`tab_selector.ts`）は、描画されてからクリックが効くまで間があり、早すぎるクリックは無視される（クリックしても X が保存済みのタブ（フォロー中）のままになる）。成功条件は `aria-selected="true"` になること（新旧どちらの DOM も持つ）で、選択されるまで 500ms 間隔でクリックし直し、選択後も 2 秒は X が戻すのを見張る。選択中のタブのクリックは更新になるので、すでに選択済みならクリックしない。

要素特定の方針: role / aria の構造 / `data-href` / `aria-labelledby` の ID 接尾辞 / `svg[data-icon]` / href / `nav` と `main` の位置関係を使う。Tailwind のクラス名と、言語依存の aria-label は使わない。

実測した事実（2026-12-20、WebView2 + CDP、Chrome）:

- **ブレークポイント**:
  - 512px 未満: 下部ナビ（`nav`）と FAB（`button`）が出て、`main header` の 1 行目がトップバー（アバター / ロゴ / 購入する）になる。インライン投稿欄は DOM に残るが非表示。
  - 512px 以上: 左カラムが出る。
  - 1024px 以上: 右の `aside` が出る。

  PC のカラム（幅 350px）でも狭い幅の表示になる。モバイル UA でも構造は同じ。

- **ナビ**: 左カラムと下部ナビは、どちらも `a[href="/home"]` を含む `nav` を持ち、`main` を含まない枝にある。
  - **下部ナビは下へスクロールすると縮む**（ホームのボタンだけが残る）。このときリンク（`a[href]`）が `button` に置き換わり、上へ戻すとリンクに戻る。そのためメインナビの判定はホームのアイコン（`svg[data-icon="icon-home"]` / `icon-home-fill`）でも行う（`mainNavs`）。`a[href="/home"]` だけで判定すると、縮んだ間だけ下部ナビと FAB が「ヘッダー・投稿欄を非表示」の対象から外れて表示される。
  - 下部ナビの枝は、`main` を含む兄弟より DOM 順で後ろにある（`isBottomNavBranch`）。幅の計測は使わない。
  - 印は属性（`data-mcx-hide-header` / `data-mcx-hide-tweet-input`）で付け、style 要素の有無を表示のスイッチにしている（`useHeaderCustomizer.ts`）。
- **トップバー行を隠すのはホーム（`/home`）と通知（`/notifications` とその配下）だけ**（`headerTopRows`。URL の pathname で判定）。検索・ブックマーク・プロフィール・リストなどの `<header>` にも tablist と他の行があるので、構造だけで判定すると検索ボックス・戻るボタン・見出しの行まで隠れる（刷新前は左ナビ `header[role=banner]` だけが対象で、これらは隠れなかった）。URL が変わったら印を外す必要があるが、`useHeaderCustomizer` は DOM の変化のたびに判定し直すので、SPA 遷移の DOM 差し替えで追従する。
- **投稿詳細と通知ページの `article`**（実測）: 投稿詳細の対象投稿と、通知ページのいいね・リポスト・フォロー等のカードは、role の無い `article`（`li[data-index]` の中）。通知のカードは `div[role=link]` の中、詳細の対象投稿は `div.contents` の中にある。刷新前は全部 `article[role=article]` だったので、NG ワード・広告の対象にするため、ハブの `screenedPostsIn` は `[role=article]` に加えて「セルの中の role の無い article（他の article に入れ子でないもの）」を返す。自動更新の新着判定などが使う `postsIn` は広げていない（通知カードの `data-href` の status ID は通知の時刻と無関係なので、新着判定に混ぜない）。
- **投稿詳細の対象投稿の写真**: `-attachments` の ID を持たないので、タイムラインと同じ「`-attachments` の直下の子」で外枠を探せない。写真のリンクから上へたどり、**文字を含まない最も外側の入れ物**（写真だけなら添付の入れ物、リンクカードや引用が同居していれば写真の外枠）に幅を掛ける（`small_image.ts`）。メディアの中に文字は無い（本文・投稿者名・時刻の行は兄弟側にある）。引用の中の写真は対象外のまま。
- **投稿の各部**: `aria-labelledby` の ID の接尾辞（`-promoted` / `-social` / `-author` / `-time` / `-text` / `-attachments` / `-counts`）で特定できる（`labelledPart`）。
  - status ID は `data-href` から取る。投稿詳細の対象投稿（role 無しの `article`）は URL から取る。
- **fiber**: 旧キー（`tweet.id_str` / `variants` / `videoId.id` / `media[0].source.variants`）は無くなり、Relay の参照になった。
  - 投稿は `tweetResults.rest_id`。
  - 動画は `video.parentElement` から数段上の `children.props` にある `mediaPermalink` / `progressiveSrc` / `controlBarTopContent.props.media.video_info.variants`（`{bitrate, content_type, url}`）。
- **引用**: `div[data-slot="embedded-tweet-frame"][role=link][tabindex="0"][data-href]`。自分の ID を指す `aria-labelledby` を持つので、それでは通知カードと区別できない。
- **動画**: プレイヤーのルートは `video` の親。
  - 再生ボタンと全面ボタンは **svg（アイコン）の有無で区別する**（`aria-label` は言語で変わる）。再生ボタンは、`video` の次の兄弟の中で、操作の帯（`[role=slider]` を含む）の外にあり、`tabindex="-1"` でなく、svg を子孫に持つ button。
  - 全面の透明ボタンは svg を持たない button で、Android のサムネイルのタップ判定に使う。PC は `tabindex=-1`、モバイル版（Android の WebView）は `tabindex` 無しで表示されている（`aria-label=メディアを表示`）。モバイル版は同じ場所に `tabindex=-1` の再生ボタン（`display:none`）もあるので、`tabindex=-1` でないものを優先する。`tabindex` の有無だけで区別すると、モバイル版で全面ボタンを再生ボタンと取り違え、操作部とみなして長押しの拡大表示から除外する。
  - GIF は `video[src*="/tweet_video/"]`。
- **メディアビューア**: `[role=dialog]`。写真のビューアは `/status/<id>/photo/N`。実機の Android の動画ビューアは今も `/<user>/status/<id>/mediaviewer`（`?source=home` 付き。中身は `[role=dialog]` で、縦の動画フィードとして video が複数あり、裏の `main` のタイムラインの video も DOM に残る）。どちらも dialog 内の動画だけを対象にする（`isMediaViewerOpen` / `isMediaViewerVideo`。dialog が無い旧 DOM のときだけ URL のみで判定する）。
  - 自動再生の停止と自動再生は、dialog の中の動画に限る（裏の投稿詳細の動画は止める）。
- **新着ピル**: 幅の広い PC 版は `[role=status]` の中の `button[aria-keyshortcuts="."]`。狭い幅（Android・狭いカラム）では `role=status` が無く、`aria-keyshortcuts` も無いことがある（中は img のアバター、svg なし）。判定は言語非依存で、(1) `button[aria-keyshortcuts="."]`（role=status の有無を問わない）、(2) 無ければ section 内でリスト（`li[data-index]` を子に持つ `ul`）と `[role=article]` の外にある最初の `button`。`data-mcx-blur-toggle` と旧 DOM のセル内は除く。更新操作のクリック検出も同じ判定（ハブの `newPostsButtonIn`）。
  - **ユーザー欄のフォローボタンを候補に入れない**: 見つけたボタンは自動でクリックするため、取り違えると意図しないフォローになる（自動更新でも起きる）。旧 DOM のおすすめユーザー欄は投稿を含まないセルで、`UserCell` の内側にフォローボタン（`data-testid` が `-follow` / `-unfollow` で終わる）がある。`UserCell` を含むセルのボタンをすべて除く。新 DOM では `UserCell` と `[role=link]` の内側を除く。
  - 新 DOM のユーザーの行（2026-12-25 実測、Chrome）: `/i/connect_people` と、プロフィールのタイムラインに挟まるおすすめユーザー欄は、どちらも `section > … > ul > li[data-index]` の中の `div[role=link]` にフォローの `button` があり、`UserCell` は無い。リストの中なのでピルの候補にならない。**ホームのおすすめユーザー欄と Android の新 DOM は未確認**（ホームは繰り返し読み込んでも表示されなかった）。
- **写真ビューアの裏にタイムラインが残る**: 新しい X の写真ビューア（`/status/<id>/photo/N`）は、ホームの上に重なる `[role=dialog]` で、裏のタイムラインは DOM に残ったまま（位置も失われない）。旧 DOM は全画面遷移でタイムラインが作り直される。そのため `return_to_last_read.ts` の「写真から戻ったら開いた投稿を画面上端へ送る」復元は、写真を開いた投稿の要素が戻った時点でまだ DOM に残っていて同じ status ID なら何もしない（動かすと約 250px ずれる）。旧 DOM で要素が作り直されていれば従来どおり復元する。
  - 長押し・ホバーの拡大表示の除外（`media_preview_target.ts`）は URL の判定に `isMediaViewerOpen`（`/mediaviewer` も含む）を使う。`isMediaViewerPathname`（`/photo|video/N` のみ）だけだと、Android の動画ビューア（`/mediaviewer`）で長押しすると X 標準の 2x 再生と同時に独自メニューが出る。
- **GIF の保存**: GIF の `video` は fiber に variants を持たず、`src` が `https://video.twimg.com/tweet_video/*.mp4` を直接指す。`videoInfoOf` は variants が無いとき `video.currentSrc || video.src` が http(s) の `.mp4` なら 1 本の variant にする（blob は対象外）。動画 ID は permalink から取れる。
- **投稿欄を隠す対象**: `inlineComposers` は pathname が `/home` のページと投稿詳細（`/<user>/status/<id>`）だけで返す。`main form` の textarea は DM・Grok・検索・リスト等にもあるので、ページを限らないと関係ない入力欄まで隠れる。SPA 遷移は `subscribeDomChanges` で印を付け直すので、ホームを離れると印が外れる。
- **横ホイールの中継（`scroll_event.ts`、PC）**: ホイールの対象から祖先に、その方向へまだ横スクロールできる要素（`overflow-x` が auto/scroll で端に達していない。写真のカルーセル等）があれば中継せず X に任せる。新 DOM の複数枚の写真は横スクロールする入れ物に並ぶため、奪うとカルーセルが動かない。
- **タブ**: タブのラベルは二重に描画される（`textContent` は「おすすめおすすめ」）。`tabLabel` で取る。
- **通知の新着**: X が通知ごとに持つ時刻（ms）で判定する。fiber を上へたどった props の `entry` にあり、新しい画面は `sort_index`、従来の画面は `sortIndex`（返信の通知で 38 段上）。
  - **`notification-<id>` は同じ通知でも変わる**（2027-01-01、Windows の実アプリの記録）: X は ID の途中の部分を時々作り直す。同じ並びの一覧に対し、1 カラムで 8 通りの ID が残っていた。ID で見分けると、作り直しのたびに先頭を新着と誤る。短い間の読み込み直しでは変わらないので、確かめるときに見落としやすい。
  - **fiber と `alternate` の両方を読み、新しい方を使う**（2027-01-01 実測）: 新しいいいねは、表示中の同じ通知に合流することがある（ID は同じまま、時刻だけが新しくなって先頭へ移る）。このとき DOM 要素から辿れる fiber は更新前のまま残り、新しい時刻は `alternate` にあった。片方だけを読むと新着を見逃す。起動直後は `alternate` が無いので、起動し直す確認では気付けない。
  - **画面に表示される時刻は使わない**: 新しい画面には `time` が無く、従来の画面の返信の `time` は秒単位。X はアカウントごとに新旧の画面を切り替えるため、記録と比べると切り替わったときに新着と誤る。
  - **表示直後は時刻が読めない**: X はサーバー生成の一覧を先に出し、React を後から結び付ける（読み込みの約 0.2 秒後に一覧、約 0.7 秒後に先頭）。下の通知から順に読めるようになり、先頭が最後になるため、**先頭が読めるまで判定も記録もしない**。
  - 実測（2027-01-01）: 読み込み直しても同じ値。1 人の複数のいいねがまとめ直されると、前の通知は消え、より新しい時刻の別の ID で現れる。いいねの取り消し、ID の作り直しの前後は未確認。
- **隠した投稿の空白**: X の仮想リストは li の高さを測って後続の `translateY` を決めるが、**高さ 0 の測定値は無視する**。そのため `display:none` でも `remove()` でも空白が残る。
  - li を `height:1px; overflow:hidden; visibility:hidden`（important）にすると、X が測り直して詰める（`collapseCell` / `expandCell`、印は `data-mcx-ad-hidden` / `data-mcx-ng-hidden`）。
  - 隠したかどうかは印の属性で判定する（rect では判定できない）。
  - 画面より上の測定済みの li を後から隠すと、見ている位置が上へ飛ぶ（X は `scrollTop` を補正しない）。
- **安全領域の余白（Android）**: 刷新後の X は `viewport-fit=cover` と `--safe-area-*`（`env(safe-area-inset-*)`）を body の余白・ヘッダの上余白・ページ高さに使う。Android の WebView はカラムやポップアップが画面端に無くてもステータスバー等の inset（実測: 上 55px・下 24px）を報告するため、タブ列の上に空白が残る。旧 X はこの変数を使っていなかった。`safe_area_reset.ts` が 4 変数を `0px !important` に上書きして戻す（Android のカラム・ポップアップ・投稿画面。ポップアップは X 以外のサイトも開くので、X のページだけで働く）。
- **未確認**: 広告の実物、センシティブ警告、通知のまとめ表示、en 表示、Android 実機のメディアビューア。

## 投稿まわりの実測（2026-12-24〜26、WebView2 と Chrome）

投稿ウィンドウ（幅 600）で `/home` を開くとインライン投稿欄が表示され、投稿してもページは `/home` のまま。**新旧の画面はアカウントごとに違うものが配信されうる。**

| 項目                  | 旧 DOM（`data-testid` あり）                                                                                                                                                                                                                                                                                                          | 新 DOM                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 送信の通信名          | `CreateTweet`（XHR）                                                                                                                                                                                                                                                                                                                  | `CreateTweet`（fetch）                                                                                                                            |
| 予約の通信名          | `CreateScheduledTweet`（XHR）                                                                                                                                                                                                                                                                                                         | `scheduleTweetCreateMutation`（fetch）                                                                                                            |
| 送信終了 → 本文が空   | 約 30ms                                                                                                                                                                                                                                                                                                                               | 約 50〜60ms                                                                                                                                       |
| 失敗（重複）          | HTTP 200。本文が残り、ボタンも押せる                                                                                                                                                                                                                                                                                                  | 同じ。ボタンは約 10ms で有効に戻る                                                                                                                |
| 失敗（通信断）        | 未確認                                                                                                                                                                                                                                                                                                                                | 本文・画像が残る。自動の再送なし（9 秒観測）                                                                                                      |
| 投稿ボタン            | `tweetButtonInline`（ダイアログ内は `tweetButton`）。空・字数超過・送信中は disabled                                                                                                                                                                                                                                                  | `form` 内の `button[type=button]`（文言は言語依存）。空・送信中は disabled、画像だけなら有効                                                      |
| 連続投稿              | 「+」で `/compose/post`。幅が広い（784）とダイアログ、狭い（投稿ウィンドウの 600）と `main` の中のページ（`[role=dialog]` なし。欄は `tweetTextarea_0` と `tweetTextarea_1`、送信は「すべてポスト」）。ダイアログでは `CreateTweet` が件数分（約 0.3 秒間隔）。全部終わるまで本文が残り、最後の終了から約 0.24 秒でダイアログが消える | 「+」で同じくダイアログ。本文はダイアログへ移り、裏のインライン欄は空で disabled になる。`CreateTweet` が件数分で、全部終わるとダイアログが消える |
| 完了の通知            | `[data-testid=toast][role=alert]`。約 4 秒                                                                                                                                                                                                                                                                                            | `body > div > section[aria-live=polite] > ol > li`（role なし）。約 4.2 秒                                                                        |
| 絵文字・GIF・@ の候補 | 絵文字は `#layers` の中（HoverCard と listbox）。@ の候補は `main` の中の listbox。GIF は幅 600 では `/i/foundmedia/search` のページ（`[role=dialog]` なし。投稿欄は DOM に無く、左上に戻る矢印）                                                                                                                                     | `<body>` 直下のポータル（順に dialog / dialog / listbox）                                                                                         |
| 予約の日時選択        | `/compose/post/schedule` のダイアログ                                                                                                                                                                                                                                                                                                 | ポップオーバー（dialog が 2 つになる。幅約 465、高さ約 395）                                                                                      |
| 本文ありで Esc        | `[role=alertdialog][data-testid=confirmationSheetDialog]`「ポストを破棄しますか？」（破棄にフォーカス）                                                                                                                                                                                                                               | 未確認                                                                                                                                            |

- 同じ操作でも幅によってダイアログになるかページになるかが変わる。予約と投票のボタンは、幅 600 のインラインの操作列には無く、`/compose/post` のページにはある（旧 DOM）。
- 隠したタイムラインの動画にも下部バーの「動画をダウンロード」が反応する。`window.hide()` の後も `document.visibilityState` は `visible` のまま。
- 新 DOM のダイアログ内の連投は、本文の欄ごとに `form` が分かれ、送信ボタンは最後の `form` にだけある。
- `compose_only.ts` を投稿ウィンドウに当てると、下部バー（`#tv-popup-toolbar`）と新 DOM の通知領域が隠れる。
- 未確認: 長文投稿（有料プラン）、新 DOM で連続投稿・予約・GIF がページになる幅があるか。

## inject スクリプトの制約

- inject スクリプトは Vite の `lib.entry` で IIFE 形式に個別ビルドされ、Rust の `include_str!()` はビルド後の `.js` パスを直接参照する。この構造上 **ES module の `import` が使えず、スクリプト間で定数を共有できない**。各 `.ts` ファイルの先頭に同じ値をローカルで `const` 定義する必要があり、共通定数ファイルは「参照用ドキュメント」であって import 対象ではない。定数変更時に全スクリプトへの同期が漏れやすい落とし穴。
- `window` 拡張の型定義がメインアプリ用と inject 用の**2箇所に分離**している。ビルドシステムが別なので統合できず、同じ `Window` インタフェースを拡張する型を両方で手動同期する必要がある。
- minify は意図的に無効化されている（デバッグ時にビルド後 JS をそのまま読めるようにするため）。

## 既知の制約: ポップアップのアカウント切替は操作なしでも呼べる

ポップアップと投稿ウィンドウのアカウント切替（`popup_toolbar.ts` → `switch_popup_session`、Android は `PopupSessionBridge`）は、X のページのスクリプトからも利用者の操作なしに呼べる。できるのは「同じ X のページを、登録済みの別アカウントで開き直す」ことまでで、別アカウントの Cookie や保存先は読めず、X 以外のページや任意の URL も開けない（表示中の URL とアカウントは、PC は Rust、Android は Kotlin のブリッジが確定し、ページの申告は使わない）。

2026-12-26 に利用者の操作へ結び付ける方法を検討し、影響に対して変更が大きいため見送った。

| 方法                                                                     | 判断                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ページ内で操作を確かめる（`isTrusted`、`navigator.userActivation`）      | 不可。inject とページのスクリプトは同じ実行環境にあり、確かめる処理を通らずにコマンドを直接呼べる                                                                                                                                                 |
| 短時間だけ有効な許可（トークン）を切替の要求に付ける                     | 不可。トークンを inject に渡せばページも読める。IPC の要求には操作の有無が載らないので、Rust が操作の直後だけ発行することもできない                                                                                                               |
| 切替のたびに Rust が確認ダイアログを出す                                 | 防げるが、通常の切替が毎回 1 手増える。ページが確認を出し続けることもできる                                                                                                                                                                       |
| **切替先の一覧を Rust のネイティブメニューで出す**（直すならこれを推す） | 防げる。ページができるのはメニューを開くことだけになり、アカウントの表示名と ID をページに渡す必要も無くなる。ただしバーの `select` の置き換え、コマンドの追加（ACL・契約）、3 つの OS の位置合わせに加え、Android は Kotlin 側にも同じものが要る |

## tauri-plugin-log

- 出力先は標準出力のみ（`TargetKind::Stdout`）。ログレベルは `cfg!(debug_assertions)` で切り替える（デバッグビルドは `Debug`、リリースビルドは `Warn`。`src-tauri/src/lib.rs`）。「ファイル出力・ローテーション」「実行時のレベル変更」は明示的にスコープ外としている（意図的な設計判断であって見落としではない）。

## IPC 定数の同期箇所

- `eval_in_webview` 用の Rust 側テンプレート文字列には、グローバル変数名（`window.__multiColumnX` など）が**文字列として直接埋め込まれている**。グローバル変数名を変更する場合、型定義2箇所・inject 各スクリプトのローカル定数に加えて、このテンプレート文字列内の埋め込みも別途更新が必要になる。見落としやすい同期漏れポイント。
- コマンド名・イベント名・ラベルプレフィックスを変更する際は、Rust 側の IPC 定数定義・TS 側の IPC 定数定義・inject 側の参照用定数ファイル（`_src/constants.ts`）・各 inject スクリプトのローカル定数・両方の `window` 型定義、という**5箇所同期**が必要。ショートカット追加時の複数箇所同期と同種の、より広い範囲に及ぶ配線ルールとして把握しておくこと。
- Android のメディアのポップアップ用ブリッジの JS 名 `__mcxMediaPopupBridge` は、`MainActivity.kt`（`MEDIA_POPUP_BRIDGE_JS_NAME`）と inject（`image_popup.ts` / `video_long_press_menu.ts`）、`types.d.ts` で一致させる。複数カラム表示フラグ `window.__mcxMultiColumnActive` は Kotlin（`MediaPopupFlagSync.kt` の `mediaPopupFlagScript`）が設定する。詳細は `android-notes.md`「メディアのポップアップ（複数カラム表示時）」。
- Android の長押しの拡大表示用ブリッジの JS 名 `__mcxMediaPreviewBridge` は、`MainActivity.kt`（`MEDIA_PREVIEW_BRIDGE_JS_NAME`）と inject（`media_preview_touch.ts`）、`types.d.ts` で一致させる。ネイティブが呼び返す `window.__mcxMediaPreviewTouch`（`onPlaying` / `onClosed` / `onPopupSelected`）の名前は `MediaLayerController.kt` の `mediaPreviewCallbackScript` と一致させる。詳細は `android-notes.md`「メディアの拡大表示（長押し）」。
- `window.__mcxVideoMenuInfo.popupUrl(element)` は、`video_long_press_menu.ts` が公開し `media_preview_touch.ts` が読む受け口（inject のエントリ間は import できないため）。動画ポップアップを開ける条件を満たすときだけ表示ページの URL を返す。ポップアップの起動スクリプトには `video_long_press_menu` が無いので、ポップアップ内のメニューに「ポップアップで表示」は出ない。表示ページの URL の `/video/<n>` の n は共有ハブが数える（新しい画面は `mediaIndexOf`、旧画面は `mediaIndexIn`。旧画面で数えるのは `tweetPhoto` と、`tweetPhoto` に包まれない `previewInterstitial`）。
- ページ内に作るメニュー（`video_long_press_menu.ts` の `#tv-video-long-press-menu`、`context_menu.ts` の `#tv-context-menu`）は、ページの移動（`popstate`、呼んだ後に `location.href` が変わる `pushState` / `replaceState`、非表示、`pagehide`）で閉じる。Android の戻る操作は `WebView.goBack()` で SPA の履歴が戻り `popstate` が起きるため、クリックでしか閉じないとビューアを閉じた後もメニューが残る。履歴フックは各ファイルの即時関数内で 1 回だけ包み、元の関数へ this・引数・戻り値をそのまま渡す（`return_to_last_read.ts` の履歴フックと共存させる）。URL が変わらない `replaceState`（X は `/mediaviewer` を `/mediaViewer` に書き換える）では閉じない。

### 既知の警告（対応不要）: X ページの DevTools に出る `ipc.localhost` の CSP 違反

- 現象: カラム等の X ページの DevTools コンソールに、`http://ipc.localhost`（macOS / Linux は `ipc://localhost`）への接続が CSP の `connect-src` 違反で拒否された旨の警告が、ページごとに 1 回出る。機能への影響は無い。
- 原因: X ページ自身の CSP に ipc 宛てが含まれない。Tauri の IPC（tauri クレート `2.13.0` 内の `scripts/ipc-protocol.js` 37-72 行付近。リポジトリには無い）は、初回の `fetch`（37 行）が失敗すると `console.warn` を出して `customProtocolIpcFailed = true` にし、`postMessage` 方式へフォールバックする（59-68 行）。設計どおりの挙動で、以降は `postMessage` で通信する。
- 不採用にした案（再検討する場合の記録）:
  - B: inject で ipc 宛ての `fetch` だけ即 reject するラップ。CSP のログは消えるが、Tauri 側の `console.warn` は残り、リスクの割に得が小さい。
  - C: `postMessage` 側の差し替え。値が `defineProperty` で固定されているため不可。
  - D: CSP ヘッダの書き換え。公式の手段が無い。

## 多言語（`__mcxI18n`）

inject の自前 UI 文言（ポップアップで開くメニュー、ヘッダーカスタマイズ、ポップアップツールバー、前回の続きへ戻るボタン、動画長押しメニュー）は日本語・英語に対応している。

- **ハブ**: `src-tauri/src/inject/_src/i18n.ts` が `window.__mcxI18n = { lang, t, setLang, apply, onChange }` を公開する。`build_init_script` / `build_popup_init_script` が `DOM_OBSERVER_HUB` の直後・他のスクリプトより前に連結する。`t` は現在言語 → ja → キー文字列の順に引く。補間は `{name}` 形式（TS 側 i18next とは独立）。
- **import しない理由**: 各エントリは独立した IIFE で、複数エントリから同じモジュールを import すると Rollup が共有チャンクを生成し、`include_str!` での連結が壊れる。そのため各エントリは必ず `window.__mcxI18n` 経由で参照する（型は `types.d.ts`）。
- **`__mcxLang` が `config` でない理由**: 初期言語は `window.__mcxLang`（"ja" | "en"）を Rust がハブより前に定義する。`config_script` の配列長・キー順は既存テストが固定しているため、言語は config に入れず別グローバルにしている。
- **辞書の追加手順**: 手順: `.claude/skills/inject-script-dev/i18n-dictionary.md`。`i18n.contract.test.ts` がキー集合・補間変数名の一致と日本語直書きを検査する。
- **翻訳しない日本語**: X の画面（DOM）と照合する値（`hide_ad.ts` / `return_to_last_read_logic.ts` の `AD_TEXTS`、`headerCustomizerTypes.ts` のキーと `ariaLabel`）は翻訳せず、`i18n.contract.test.ts` の許可リスト（ファイル＋部分文字列＋理由）に載せる。新たに照合用の日本語を足すときは許可リストに理由付きで追加する。未使用の許可項目が残っていてもテストが失敗する。
- **即時反映**: カラムは設定画面で言語を適用すると全カラムへ `WEBVIEW_SCRIPTS.setInjectLanguage(lang)` を送り、再読み込みなしで切り替わる。`setInjectLanguage` は "ja" 以外を "en" に丸め、任意の文字列を埋め込まない。グローバル名 `__mcxI18n` は Rust の `globals::MCX_I18N` と `contracts/ipc-constants.json` で同期され、`__multiColumnX` と同様に `ipc.ts` の eval テンプレートへ直接埋め込まれている（名前を変えるときはここも更新）。
- **ポップアップ**: 即時反映の対象外。作成時の言語（`current_ui_lang`）で初期化され、新しく開くものから反映される。

## キーボードショートカット

- `Ctrl+A` はブラウザ標準の「全選択」と競合するため、アカウント管理には `Ctrl+Shift+A` を意図的に割り当てている（実 DOM 検証ではなく設計判断レベルの回避）。
- `Ctrl+1〜9` によるカラムジャンプは inject スクリプト側では実装しない方針。理由はカラム順序情報が WebView 側からアクセスできないため。またモバイル（Android）は非対応で、デスクトップのみの仕様。
- ショートカットの無効化はダイアログ表示状態と連動させる設計。ダイアログ表示中にショートカットキーが発火してダイアログ内の入力と衝突するのを防ぐ目的で、z-index 回避のための WebView 退避とは別軸のキーボード側の衝突対策になっている。
- テスト戦略として、各キー×各リスナー経路（window keydown / Tauri listen）ごとに個別テストを追加する一方、アンマウント後のリスナー解除確認は代表ケース1つにまとめて冗長性を避ける方針を採っている。

## 自動更新（`auto_reload.ts`）の更新方式と新着判定

対象: `src-tauri/src/inject/_src/auto_reload.ts`（`triggerReload`）と、呼び出し側の `src/`（`useAutoReload` / `src/hooks/useColumnNavigation.ts` の `handleReload` など）。X の DOM は変わりやすく、以下は 2026-09-20 に実 X（Chrome・ログイン済み）で計測した結果と、2026-12-01 に実アプリ（Windows / WebView2）で再計測した結果に基づく。

### 更新方式（ページ種別ごと）

| ページ                                              | 方式                                           | 補足                                                                                                                                                                                                                    |
| --------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 通知（`/notifications`、`/notifications/mentions`） | **表示状態の一時差し替え＋`visibilitychange`** | `document.visibilityState` / `hidden` を同一タスク内で hidden → visible に差し替えて `visibilitychange` を 2 回発火し、差し替えを元へ戻す。スクロールしない（`triggerVisibilityRefresh`）                               |
| 検索（`/search`）                                   | **タイムライン根元の位置の一時的なずらし**     | セルの親〜`section` 直下の祖先の `getBoundingClientRect` を距離ぶん上へずらして `scroll` を発火 → 100ms 後に戻して再発火。スクロールしない（`triggerSearchShiftRefresh`）。セル／枠が無ければ従来のスクロール往復へ退避 |
| おすすめ・リストタブ（ホーム）                      | 選択中タブの再クリック（`reselectTab`）        | 再クリックだけで `HomeTimeline` / `ListLatestTweetsTimeline` が発火する（実測）                                                                                                                                         |
| フォロー中                                          | `focus` イベント＋新着ボタンのクリック         | タブ再クリックはドロップダウンが開くだけで取得できない                                                                                                                                                                  |
| リスト詳細（`pageType: "list"`）                    | **自動更新の対象外**                           | 軽い再取得の手段が無い。設定パネルの自動更新設定・カウントダウンも出さない（`isAutoReloadSupported`）                                                                                                                   |

### 新しい X の画面での更新方式（2026-12-20 実測）

上の表は刷新前の X の実測。新しい X（`li[data-index]` のセル・`button[role=tab]`）では次のとおり変わる。**取得が起きたかは fetch（Playwright の `page.on('request')` など）で観測して判定する**（DOM の変化や画面だけでは新着が無かっただけと区別できない）。

| ページ（新しい X）             | 方式                                                                                | 実測                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| おすすめ・リストタブ（ホーム） | 選択中のボタンのタブの再クリック（`reselectTab`）                                   | `HomeTimeline` / `ListTimeline`（Windows・Android とも取得される）。`a[role=tab]`（探索ページなど）は押すと URL が変わるので押さない（`tagName !== "A"`） |
| フォロー中（ピルが無いとき）   | Windows: 「.」キー / Android: プルして更新（タッチの再現）                          | `HomeLatestTimelineQuery`。focus・visibilitychange・スクロール往復では Windows・Android とも取得されない（0/N）                                           |
| 検索                           | Windows: 「.」キー / Android: プルして更新（タッチの再現）                          | `SearchByRawQuery`。位置の読み出しのずらし・スクロール往復・選択中タブの再クリックでは取得されない                                                        |
| 通知                           | `visibilitychange`（従来どおり）。手動更新だけは Windows: 「.」キー / Android: プル | `NotificationsTimeline`（下記「通知の更新」）                                                                                                             |

- 「.」キー（`dispatchRefreshShortcut`）: X の「新しいポストを読み込む」ショートカット。`document` へ keydown / keyup を送る。入力中（`isTyping`: 変換中・10 秒以内の入力・ダイアログの中・書きかけの投稿）は送らない。入力欄にフォーカスが残っているだけなら送る。X は `document.activeElement` が入力欄だと「.」を無視する（実測）ので、送る間だけフォーカスが無いように見せ、取得の 0.5〜0.8 秒後に X が外すフォーカスは入力欄へ戻す。**Android の新しい X は「.」を無視する**（ホーム・検索で取得 0）ので、Android（`__multiColumnXConfig.mediaPopupRequiresMultiColumn`）はプルを使う。
- プルして更新（`dispatchPullToRefresh`）: `touchstart` → `touchmove` を 15px ずつ（約 16ms 間隔）450px 下へ → `touchend` を、指の位置（画面中央・y=400）にある**要素**へ送る。`document.body` / `section` / `main` へ送ると X は反応しない（実測: 要素 3/3、body は 1/4 以下）。先頭へ戻した直後（`triggerReload(true)` のスクロール直後）は X がスクロール位置を更新する前で無視されるため、250ms 待ってから始める（待ち 0ms: 1/3、100ms: 3/3、250ms: 3/3）。実測は Android エミュレータ（フォロー中 4/4、検索 3/3）。始めるのは、先頭を表示していて、利用者が触れておらず、指の位置がタイムラインの上のときだけ（`canStartPullAt`）。指の位置は画面中央で、y は 400px か高さの半分の小さい方。それが一覧の下端より下なら一覧の中ほどにする（**一覧の下の余白へ送っても X は反応しない**。結果 0 件の検索で、余白は 0/6、一覧の中は 6/6）。途中でページの変化・スクロール・利用者のタッチ・ダイアログ・拡大表示があれば `touchcancel` で取り消す。引き下げると一覧が動くので、途中では指の位置がタイムラインの上かを見ない。非表示のページでは始めない。
- **新着ピルの自動クリック**: 押すと先頭へ移動するので、利用者が先頭から離れている間は押さず、監視（最大 30 秒）を続けて先頭へ戻ったら押す。離れているのが X の挿入によるものかは、先頭だった投稿が画面上の同じ場所に残っているかで見分ける。先頭の投稿は更新で入れ替わる（Windows のおすすめで開始の約 0.7 秒後）ので、先頭を表示している間は覚え直し、利用者が離れたら捨てる。確かめられないときは、開始の 1 秒前からの入力か戻る操作があれば利用者によるものとみなす。スクロールの操作だけを数えると、「前回の続きへ」ボタンや戻る操作でスクリプトが動かした位置を X の挿入と取り違える。
- 自前で送る入力（キー・タッチ・クリック）は `window.__mcxOwnInput` が真の間だけユーザー操作・更新ローディングバーの合図・押下中の判定に数えない（数えるとプル後に自動更新が止まる／自動更新でバーが出る）。
- 新しい X のタイムラインの判定は `isNewTimelineDom`（セルがあり `[data-testid="cellInnerDiv"]` が無い）。セルが無いときは従来の方式へ回る。旧 DOM の検索は従来どおり位置のずらし。
- **通知の更新（2026-12-26 実測、Android エミュレータ、すべて・@ポスト）**:
  - `visibilitychange` の偽装で直接起きるのは件数（`fetchNotificationBadgeCountsQuery`）の取得で、一覧（`NotificationsTimeline`）の取得はその後に続く。**直前の一覧の取得から数秒以内だと、件数だけで一覧は取得されない**（0.7〜3 秒後で 0/3。4〜6 秒後は、1〜2 秒遅れて取得された回と、されなかった回がある）。X は表示中の通知で約 30 秒ごとに一覧を取得するので、その直後の更新は空振りする。十分たっていれば約 0.2 秒後に取得される。
  - プルは直前の取得から 1〜2 秒でも毎回取得した。このため、続けて操作されうる Android の手動更新（ダブルタップなど。`triggerReload(true)`）だけプルを使う。始められないとき・途中で取り消したとき・裏のカラムでは、従来の偽装を送る。自動更新は偽装のまま。
  - デスクトップでも、一覧の取得の 3 秒後の偽装は件数だけで（アプリの Windows 版 0/2、Chrome 0/2）、12 秒後は一覧も取得した（1/1）。「.」キーは取得の 1〜3 秒後でも毎回、送ってすぐ取得した（Chrome とアプリの Windows 版、すべて 8/8・@ポスト 6/6。位置とフォーカスは動かない）ので、デスクトップの手動更新に使う。入力中と旧画面では偽装を送り、一覧が 0 件で新旧を見分けられないときは両方送る（0 件で「.」キーが効くかは未確認）。選択中のタブの再クリックでは取得されない（0/2）。
  - 「.」キーは **Android** の通知では効かない（0/2）。
  - 裏のカラム（`onPause` と `View.GONE`）は、通知に限らず取得が起きない。表示すると X がすぐ取得する。
- 検索は 15 分あたりの上限が小さい（`SearchByRawQuery` は 50 回程度）ので、実機の計測で連打しないこと。

従来のスクロール往復（`triggerScrollRoundtrip`。**検索で必要な要素が見つからないときの退避用に残る**方式。通知からは使わない）の実測パラメータ（変更するときは必ず再計測すること）:

- 距離: **取得に必要な距離はビューポート高さの約 21〜24%**（固定値ではない）。実測: Chrome（高さ 594px）で 120px は取得なし・140px は取得あり、実アプリの検索カラム（WebView2、高さ 1424px）で 250px・300px は取得なし・350px 以上は取得あり。固定の 250px では背の高いカラムで届かず更新されなかった（2026-09-20 に実アプリで再現・修正）。現在は `max(250px, ビューポート高さ × 0.5)`（実カラムで 712px が 2/2 取得）。通知カラムでも当時は同じ距離で動いたとしていた（高さ 416px は約 105ms 後に取得、1424px では 250px は取得なし・712px は取得あり）が、**2026-12-01 の再計測で通知ではスクロール往復が取得されない（0/6）ことが分かった**（下記）。この「約 105ms 後に取得」は検索の実測として扱い、通知には当てはまらない。
- 待ち: 16ms・50ms・300ms・数秒は取得される。**同一タスク内（0ms）と 1 フレーム（rAF）での即戻しは取得されない**ので、必ず `setTimeout` を使う。
- 取得は `scrollTop = 0` の約 0.06〜0.9 秒後に起きる。監視は**先頭へ戻した後**に始める（往復中は `isScrolling()` で打ち切られるため）。
- 直前の試行から約 4〜5 秒以内は取得されない例がある。自動更新の最小間隔（10 秒）では問題にならないが、二重実行ガード（`scrollRoundtripRunning`）は必要。
- 手動更新（`triggerReload(true)`）の「`scrollTop = 0` の直後に往復を開始」も、深くスクロールした状態から実測で動く。
- 検索・通知のタブは `<a role="tab">` で、`reselectTab()`（`div[role='tab']` のみ）では押せない。

### 通知・検索の更新方式と X の内部動作（2026-12-01、画面を動かさない更新）

従来は通知・検索とも「下へスクロール → 60ms 後に先頭へ戻す」往復で X に取得させていたが、画面が上下に動いて見えるため、スクロールせずに取得を促す方式へ変えた。`triggerReload` は通知を `triggerVisibilityRefresh`、検索を `triggerSearchShiftRefresh` へ振り分け、検索で必要な要素が見つからないときだけ従来の `triggerScrollRoundtrip` へ退避する。どちらも更新の最初に `primeNewnessBaseline()`、最後に `pinScrollTop` → `waitForNewTweet()` を呼ぶ（従来の往復と同じ後処理）。

**X の内部動作（取得のきっかけ）**

- 仮想リスト（AbsolutePower）の `_edgeProximity` が「先頭付近」の条件の **false → true** になった瞬間に `_handleNearTop` → `_fetchInitialOrTop` を呼び、最新側カーソル付きの要求（`SearchTimeline` / `NotificationsTimeline`）で取得する。
- スクロール量は、タイムライン根元の要素の `getBoundingClientRect().top` から算出する（`scrollY` ではない）。そのため位置の読み出しを一時的にずらして `scroll` を発火し、戻して再発火すれば、実際にスクロールしなくても「先頭から離れて戻った」と認識される。
- 通知ではこの経路が働かず、`visibilitychange`（非表示 → 表示）が取得のきっかけになる。

**通知: `triggerVisibilityRefresh`**

- `document` に own プロパティとして `visibilityState` / `hidden` を同一タスク内で hidden → visible に差し替え、各状態で `visibilitychange`（`bubbles: true`）を `document` に発火し、`finally` で必ず元の descriptor へ戻す（元が無ければ `delete`）。
- 実際にカラムが非表示（Android の非アクティブタブなど）のときは、戻した後にもう一度 `visibilitychange` を発火して X に実際の状態を伝え直す。
- 実測（Windows / WebView2、通知カラム高さ 377px）: 10 秒間隔で **24/24**・約 **7ms** 後に取得。フォーカス無し（素の CDP）6/6・ウィンドウ最小化 6/6（カラムの `visibilityState` は visible のまま）でも有効。実通知が 1 回の取得で先頭に表示され、`scrollTop` は 0 のまま。
- 従来のスクロール往復は通知では **0/6**（X 自身の 30 秒周期の取得の 8 秒後・20 秒後に実施。定期取得とは区別できている）。
- 通知に検索の方式（位置の偽装）は効かない（0/4）。

**検索: `triggerSearchShiftRefresh`**

- 置き換えた `getBoundingClientRect` は `finish` で必ず先に元へ戻し、待っている間に別ページへ遷移していれば後処理（`pinScrollTop` / `waitForNewTweet`）はしない。セルが無い・祖先が `section` の子孫として連続して取れないときは従来のスクロール往復へ退避する。
- 実測（Windows / WebView2）: 根元要素（セルの親）のみ 2/2、セルの親〜`section` 直下の祖先すべて・祖先＋セルは 9/9（いずれも約 105ms 後に取得）。待ちは 60〜200ms で有効（中間の 100ms を採用）。`scrollY` の偽装は不要。取得が起きなかった回（X の間隔制限）の録画は 1 枚のままで、画面は動いていない。
- 直前の取得から数秒以内は X が取得しない（定期取得の 3 秒後は 0/2）。自動更新の最小間隔（10 秒）では問題にならない。
- 従来の往復の実測は検索で 3/3（約 106ms）。検索に `visibilitychange` は効かない（0/3）。

**不採用にした案と理由**

| 案                                                        | 結果・理由                                                                                                                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| View Transitions で直前の画面を重ねたまま往復             | 取得は 3/3・本文の見た目は変わらないが、重ねた画面でクリックが効かなくなる可能性が高く、スクロールバーのつまみが動いてしまう |
| `translateY` で見た目を打ち消しながら往復                 | X が要素の位置を見るため、スクロールがなかったことになり取得されない（通知・検索とも 0/3）                                   |
| `focus` / `blur` → `focus` / `online`（offline → online） | 通知で 0/3                                                                                                                   |
| IntersectionObserver のコールバック偽装・`scrollY` 偽装   | 検索で 0                                                                                                                     |
| 通知に位置の偽装（検索の方式）                            | 0/4                                                                                                                          |
| 検索に `visibilitychange`                                 | 0/3                                                                                                                          |

**依存と注意**

- **どちらの方式も X の画面の内部動作に依存する。** X の更新で効かなくなる可能性があるため、リリース前に実機で通知・検索の更新で取得が起きることを確認する（実機の検証は「実アプリ（WebView2）での検証手順」を参照。取得の有無は X の定期取得と区別して判定する）。
- 差し替え（`visibilityState` / `hidden` / `getBoundingClientRect`）は必ず元へ戻す。もとの own descriptor を退避して復元し、退避が無いときだけ `delete` する（`delete` だけだと他者が定義した own プロパティを消す）。画面には要素・スタイルを加えない。
- `scrollRoundtripRunning` は従来の往復と検索の置き換えで共有する実行中フラグ。常時監視（`handleScrollRoundtripPageChange` / `correctExternalScrollOffset`）の対象は `isScrollRoundtripPage`（通知・検索）のままで、**更新方式とは別**。更新の方式を変えても常時監視の対象は変えない。
- 従来の `triggerScrollRoundtrip` は検索の退避用として残す（削除しない）。

### 通知ページの構造

- X 自身が約 30 秒ごとに `NotificationsTimeline`（と `ViewerBadgeCounts`）をポーリングしている。検証では操作直後のリクエストを因果と見なさず、必ずこの周期と区別すること。
- article は 2 種類。`data-testid="tweet"`（返信・メンション。status リンクと `time` を持つ）と `data-testid="notification"`（いいね・リポスト・フォロー。**status リンクが無い**が `time[datetime]` はある）。
- `time[datetime]` は ISO 8601 UTC（例 `2026-09-19T00:45:55.510Z`）。

### 新着判定

- 旧方式（監視開始時のスナップショットに無い ID が現れたら新着）は、おすすめのように取得のたびに表示が入れ替わるタイムラインで、更新のたびに誤って新着と報告した（実測 8/8）。
- 現方式: ページを開いてから**見たことのある最大の status ID より新しい ID** が現れたときだけ新着とする（`createNewnessTracker`。ID の大小は数値文字列の比較 `compareStatusIds`。BigInt は inject のビルドターゲットに依存させないため使わない）。実測の誤報告は 8 回中 2 回まで減った。
- 通知ページは投稿の ID ではなく、X が通知ごとに持つ時刻の最大値（`latestNotificationTimeMs`）で判定する（上記「通知の新着」）。X がこの時刻を持たなくなると、誤検知はしないが新着も報告しなくなる。
- 基準はページ読み込み（IIFE 再実行）でリセットされる（通知ページだけは下記の記録から復元する）。通知以外は `page_newness.ts` がページごとに持つ（検索は `q` と `f` で区別）。カラムが最初に開いたページの基準は、ほかのページへ移っても残す。それ以外のページは開くたびに作り直し、前のページの一覧が残っている間と、一覧が入れ替わってから 2 秒間は報告しない。古いが未見のおすすめ投稿は新着として数えない。
- ユーザーがスクロール中は報告しない（仮想リストの入れ替えの誤検出ガード）。通常ページの監視窓では見えた値を基準へ取り込む。
- **通知ページの前回の記録**（`notification_record.ts`）: 見た通知の最新の時刻を、アカウントの WebView の `localStorage` にカラム（WebView のラベル）ごとに保存し、次にページを開いたときの基準にする。記録が無い・読めない・形式の版が違うときは、最初の表示を基準にするだけで報告しない。
  - 記録は「表示した」時点で更新する。バッジを消さずに閉じても、次の起動では報告しない。
  - **ホーム・検索・リストには使わない**: 閉じている間に新しい投稿がほぼ必ず入るため、起動のたびに報告することになる。
  - 削除したカラムの記録は残る（アカウントのデータを消すと一緒に消える）。

### 通知・検索ページの常時監視（ずれの即時補正と新着の報告）

- **背景（2026-10-07 実測、実アプリの通知カラム）**: X 自身の約 30 秒周期のポーリングが新着を先頭へ挿入すると、**先頭（`scrollTop` 0）を表示していても旧先頭の位置が保たれ、`scrollTop` が 0→136 のようにずれる**（新着は画面の上に押し出される）。自動更新の監視窓（30 秒）や先頭固定（1.5 秒）の外で起きるため、更新時だけの補正では次の自動更新まで新着が見えず、報告もされなかった。さらにページを開いて最初の自動更新より前にずれると「ユーザーのスクロール」とみなされ、`triggerReload` が `isScrolling()` で毎回 return して自動更新が止まったままになった。基準も最初の自動更新で初めて作られていたため、それまでに入った新着は報告されなかった。
- **方式**: 通知・検索ページで scroll イベントと DOM 変化（`document.body` の childList+subtree）を常時監視する（`handleScrollRoundtripPageChange`）。
  - ずれの補正（`correctExternalScrollOffset`）: 最後に観測した位置（`lastObservedTop`、初期値 `null`）が 0 で、今が 0 より下なら、ユーザーによるスクロールの可能性が無い限り `scrollTop = 0` に戻す。先頭以外→先頭以外の変化は補正しない。
  - X の挿入の見分け（`isShiftedByInsertion`）: X は見ている位置を保つので、先頭だった項目が画面上の同じ場所に残る。40px 以上ずれたのに、その項目の移動が 8px 以下なら挿入と確定し、入力やページを開いた直後の猶予に関係なく先頭へ戻す（触れている間は、離してから戻す）。利用者のスクロールと、戻る操作での位置の復元では、項目がずれた分だけ動く。項目が動いたことは利用者の証拠にはせず、下の従来の判定へ回す。
  - ユーザーによるスクロールの可能性（`isLikelyUserScroll`。誤判定は常にこちらへ倒す）: ユーザー入力（`wheel` / `touchstart` / `keydown` / `mousedown`）から 1000ms 以内、マウスボタン・タッチが押されたまま（`mouseup` / `touchend` / `touchcancel` / `dragend` / `blur` / ボタンを押していない `mousemove` まで。タッチは最後に動いてから 10 秒まで。触れた要素が描き直されると、離したことが届かないため）、ページを開いてから・`popstate`（戻る/進む）から 2000ms 以内（X が表示位置を復元することがあるため）。**縦に動かないホイール（`deltaY === 0`）は数えない**（カラム群の横スクロールを `scroll_event.ts` が親へ中継するため、数えると横スクロール直後の挿入でずれたまま固着する）。
  - 新着の報告: 先頭を表示している間に `absorb` が基準より新しいものを見つけたら、その場で報告する。基準が無ければ基準になるだけ（ページを開いて最初に表示された一覧は報告しない）。**先頭以外を表示している間は基準へ取り込まない**（取り込むと、下を読んでいる間に先頭へ入った新着が黙って吸収され、先頭へ戻っても報告されない）。先頭へ戻ったときの scroll イベントで報告される。
  - 検索の位置の置き換え中・従来のスクロール往復の実行中（`scrollRoundtripRunning`）は補正・判定とも何もしない（往復の下方向スクロールや合成した `scroll` に反応して状態を乱さないため）。
  - 既存の更新時の判定（`primeNewnessBaseline` / `waitForNewTweet` / 先頭固定）は残している。同じ tracker を共有するので二重報告にはならない。
- **DOM 監視に共有ハブ（`dom_observer.ts`）を使わない理由**: ハブは requestAnimationFrame でまとめて配信するため、描画されていないカラム（Android の非アクティブタブ、ダイアログ表示中に退避したカラム）では止まり、見ていないカラムの新着報告が遅れる。
- **DOM 監視ハブ（`dom_observer.ts`）は変化の記録を持たず、購読者へ引数なしで通知する**: 隠れたページ（非表示のカラム・閉じた投稿画面）では rAF が止まるため、`MutationRecord` を溜めると取り除かれた要素への強参照ごと解放されなくなる。購読者の型は `() => void`。同じ理由で、rAF の flush でだけ空になる入れ物（`Set<Element>` 等）に要素を溜めない。`popup_toolbar_space.ts` は `document.hidden` の間は要素を溜めず、全体の再判定の印だけを付ける。
- **多重注入対策**: `window.__multiColumnX.disposeAutoReloadWatchers` で前回の監視を解除してから登録する（単体テストはモジュールを読み込み直すため、これが無いと前のテストのインスタンスが干渉する）。
- **不採用**: 「自分で先頭へ戻したことがあるか（`hasProgrammaticTop`）＋ユーザー操作フラグ」方式（PR #204 の初版）。ずれは更新時にしか直らず、起動直後のデッドロックも解消できない。先頭でホイールを回しただけで、次に自分で先頭へ戻すまでユーザー扱いが続く。
- **既知の限界**: 先頭の項目で見分けられないとき（先頭の項目が隠れている・識別子が表示の途中で変わったなど）は時間での判定になり、入力から 1 秒以内・ページを開いて 2 秒以内に X が挿入すると、ユーザーが動かすまで自動更新が止まる（安全側）。WebView2 ではスクロールバーの押下で `mousedown` が届くことを CDP で確認済み（2026-10-07）。他プラットフォームのスクロールバー・実機（Android / macOS / Linux）は手動テストで確認する。
- **計測時の注意**: 往復スクロールの直後に `NotificationsTimeline` の取得が起きない回があった（2026-10-07、高さ 336px の通知カラム。初回自動更新・手動更新とも、取得は X の 30 秒周期だけ）。当時は食い違いの原因が分からなかったが、2026-12-01 の再計測で通知ではスクロール往復が取得されない（0/6）ことが分かり、通知は `visibilitychange` による更新へ変えた（上記「通知・検索の更新方式と X の内部動作」）。`__TAURI_INTERNALS__.invoke` は書き換えられず、Tauri の IPC は CDP の Network にも出ないので、報告の確認はメインウィンドウ（`http://localhost:1420/`、`%LOCALAPPDATA%\com.natsuyasai.multicolumnx\EBWebView\DevToolsActivePort`）の未読バッジ（`[data-testid="unread-badge"]`）で行う。

### 開発ビルドでの自動更新の二重実行（`useAutoReload`）

`setRemaining` の更新関数の中で `invoke` していたため、`React.StrictMode`（`src/main.tsx`）の開発ビルドでは更新関数が 2 回実行され、自動更新ごとに `triggerReload` が同じミリ秒に 2 回呼ばれていた（2026-10-07 実測。リリースビルドでは 1 回）。state の更新関数に副作用を書かないこと。現在の自動更新はフックごとのタイマーではなくスケジューラ（`autoReloadScheduler`）が 1 本の tick で発火し、`useAutoReload` は表示用の状態を購読するだけである（`auto-reload-throttle-notes.md`）。

### タイムライン応答の報告（自動停止の入力）

`auto_reload.ts` のタイムライン取得の観測（XHR は `installTimelineXhrObserver`、fetch は `installTimelineFetchObserver`）は、完了時（`loadend`）の `status` とレスポンスヘッダ（`headersRaw`）を `report_timeline_response` で報告する（Android は既存のレート制限ブリッジに `kind: "timelineResponse"` で載せる）。報告するのは 429・403 か、レート制限ヘッダが 3 つ揃った応答だけ。レート制限モニターの設定（`apiRateLimitMonitorEnabled`）が OFF でも動く。対象は URL が `*Timeline`（旧）または新しい X の `HomeLatestTimelineQuery` / `SearchByRawQuery` の取得（`UserTweets` / `TweetDetail` などは含めない。`refresh_loading_logic.ts` の `isTimelineRequestUrl`）。**新しい X はタイムライン取得に XHR ではなく fetch を使う**（実測: `HomeTimeline`・`HomeLatestTimelineQuery`（フォロー中）・`ListTimeline`・`NotificationsTimeline`・`SearchByRawQuery`（検索）。XHR は `flow/timeline.json` だけ）。fetch は応答の `status` とヘッダーだけを読み（本文は読まず clone もしない）、呼び出し側には元の Promise をそのまま返す。ヘッダーは `getAllResponseHeaders()` と同じ形式の文字列に直して XHR と同じ経路で報告する。レート制限モニター（`api_rate_limit_monitor.ts`）も fetch を観測する（`__fetchRateLimitPatched`）。

### 自動更新と手動更新

- 手動更新（`triggerReload(true)`）は自動更新と違い、ユーザーのスクロール中でもスクロール位置にかかわらず先頭へ戻して更新する。既知の副作用: 公式設定配布のたびに配布元の閲覧中カラムが先頭へ飛ぶ。メディアの拡大表示の要求から閉じるまで（`window.__mcxMediaPreviewHold`）は、自動更新だけを次の周期へ持ち越す（PC は `media-preview-notes.md`、Android の長押しは `android-notes.md`「メディアの拡大表示（長押し）」）。

### 実アプリ（WebView2）での検証手順

実アプリ固有の条件（カラムの寸法など）は Chrome 拡張では再現できない。ポートを固定（9222 等）にするとアカウントごとに別の WebView2 環境が起動して最初の 1 つしか取れないため、`--remote-debugging-port=0` で起動してアカウントごとの `DevToolsActivePort` からポートを読む。実機で CDP から検証するときは `Page.reload` しない（注入済みの設定が消える）。（手順: `.claude/skills/autonomous-manual-test/procedures.md`）

### 未確認事項

- 通知の `visibilitychange` 方式は Windows / WebView2 と Android で、検索の位置のずらし方式は Windows / WebView2 のみで実測。Linux のネイティブ WebView での取得は未確認（手動テストで確認する）。従来のスクロール往復（検索の退避）は通常の Chrome での実測のみで、ネイティブ WebView での `scrollingElement` とスクロールイベントの挙動も未確認。
- 検索の「最新」以外のタブ、デスクトップの `/notifications/mentions`（通知（@ポスト））、動画再生への影響、取得が起きた回の見た目（画面が動かないことの目視）は未確認。
- 体感（位置ジャンプの見え方）は目視での評価が必要。
- フォロー中の更新間隔は最低 1 分が必要とのユーザー申告があるが、実測では未確認。60 秒未満のカラムへの警告や下限は設けていない。

## 手動更新のローディングバー（Issue #264）

対象: `auto_reload.ts` の「手動更新のローディングバー」節（`showLoadingBar` 〜 `installTimelineXhrObserver`、`triggerReload` 内の `startRefreshLoading`）と、純粋ロジックの `refresh_loading_logic.ts`（`auto_reload.ts` からのみ import）。スマホなどでダブルタップしても取得中なのか開始できていないのか分からない、という問題への対応で、カラム上部に細いバーを出す。

### 対象と終了条件

- 対象は `triggerReload(true)`（手動更新）と、X 自身が処理する更新操作（下記）。自動更新（`triggerReload()`）とプルダウン更新は対象外。`isScrolling()` で更新自体がスキップされたときは出さない（`startRefreshLoading` は `isScrolling()` の直後）。
- X 自身の更新操作（選択中タブの再クリック、新着ポストのピル、「.」キー）も `startWatchers()` が `window` の `click` / `keydown`（capture, passive）で検知してバーを出す。ページ種別の制限なし。選択中でないタブの切替は対象外。
- 判定は `refresh_loading_logic.ts` の `isLoadingRefreshClickTarget` / `isLoadingRefreshShortcut` / `isEditableKeyTarget`。これは `return_to_last_read_logic.ts` の `isRefreshClickTarget` / `isRefreshShortcut` / `isEditableEventTarget` と**同じ条件の複製**。`return_to_last_read_logic.ts` は別 inject エントリのため `auto_reload.ts` から import できない（共有チャンクが生じ、`include_str!` 連結が壊れる）。連結後のトップレベル名の重複を避けるため別名にしている。**判定条件を変えるときは両方を揃えること**（前回の境目へ戻る機能側も同様）。
- 終了条件は、手動更新の**後に始まった** GraphQL のタイムライン取得（XHR は `loadend`、fetch は応答の到着）がすべて完了したら、最低表示 400ms 経過後に消える。取得が一度も始まらなければ 1.5 秒で消える。全体の上限は 15 秒。ページ遷移（`location.pathname` の変化）でも消える。

### 実測（2026-11-05、WebView2 + CDP、実アカウント）

- ホーム `HomeTimeline`: 更新の約 7ms 後に開始し、約 0.7 秒で完了。
- リスト `ListLatestTweetsTimeline`: 約 9ms 後に開始し、約 0.3 秒で完了。
- 通知: 更新直後に取得なし（`NotificationsTimeline` は X の約 30 秒ポーリングで起きるだけ）。取得が起きないので 1.5 秒で消える。
- `flow/timeline.json` は約 3 秒ごとの定期ポーリングで更新と無関係なので対象外（`isTimelineRequestUrl` は GraphQL の `*Timeline` だけを真にする）。
- X 自身の更新操作: リスト「情報」のアクティブなタブをクリック → 約 5ms 後に `ListLatestTweetsTimeline` が開始し、約 0.3 秒で完了。クリックは capture で X の処理より先に呼ばれるため、直後に始まる XHR は追跡対象になる。
- **未計測**: 検索（`SearchTimeline`）、フォロー中（`HomeLatestTimeline`）、Android 実機。スクロール済みの状態でのタブ名クリック（X が先頭へ戻すだけで取得しない可能性）は**未確定**（手動確認項目）。

### 上限 15 秒の根拠

X の XHR ラッパーは `timeout` の既定が 0（無制限）で固定のタイムアウト値が無く、モバイル回線では約 10 秒待つことがあるため。取得が止まったままでも 15 秒で必ず消える。

### 落とし穴

- XHR・fetch のパッチは `api_rate_limit_monitor.ts` とは**別のフラグ**（`__mcxLoadingXhrPatched` / `__mcxLoadingFetchPatched`）で 1 回だけ行う（監視設定に左右されない）。再注入時はパッチを重ねず `window.__mcxTimelineXhrListener` を差し替える。
- バーは `document.documentElement` 直下に置き、`pointer-events: none`・`aria-hidden="true"`。`prefers-reduced-motion` では静止表示にする。不確定アニメーションは `transform` のみでレイアウトを動かさない。
- バーを隠すときは要素ごと `remove()` する（再表示時に作り直す。値が変わるときだけ代入して MutationObserver とのループを避ける）。
- 手動更新の前から進行中だった取得は追跡しない（`requestStarted` は表示中のみ pending に入れる）。再度の手動更新ではバーは 1 本のまま、起点時刻だけ更新する。

### 不採用案

- 固定時間だけ表示: 更新の実態と無関係で、遅い回線で早く消える。
- X の DOM のスピナーの消滅待ち: X の DOM 変更に弱い。
- React 側（タブ）へのイベント: IPC・ACL の追加が必要で、カラム内の見た目にも合わない。

### 手動確認が必要な点

- Android 実機（スワイプ領域のダブルタップ）、検索・フォロー中の取得タイミングの実測、ライト／ダーク両テーマでの見え方。

## 前回の境目へ戻るボタン（`return_to_last_read.ts`）

対象: `src-tauri/src/inject/_src/return_to_last_read.ts`（DOM グルー・IIFE）と `return_to_last_read_logic.ts`（純粋ロジック）、カラム設定 `returnToLastReadEnabled`（既定 false）。ホームカラム（`pageType: "home"`）にだけ注入し、設定は起動時の config から読む。設定の適用は WebView の作り直し（`columnBuildSignature`）で反映する。以下は 2026-09-23 に実 X（Chrome・ログイン済み）で計測・検証した結果。

### タブごとの更新後の並び（実測）

| タブ       | 取得の手段（`auto_reload.ts`、変更なし）       | 更新後の並び                                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| フォロー中 | `focus` → 「N 件のポストを表示」セルのクリック | 新着が先頭側に入る。更新前の先頭数件は**連続したまま**下に残るが、それより下の旧投稿の一部が新着の間へ**移動**する（70 件取得時、旧 #0〜#5 は 66〜71 番目に連続、旧 #6/#7/#9/#13/#14 は新着の間へ）。旧 #0 だけが先頭に残り、旧 #1 以降が下に連続した例もある |
| おすすめ   | 選択中タブの再クリック                         | 新着が先頭に入り、旧投稿は同順で下に残った                                                                                                                                                                                                                    |
| リストタブ | 選択中タブの再クリック（ボタン無しで即挿入）   | 新着が先頭に入り、旧投稿は同順で下に残った                                                                                                                                                                                                                    |

- フォロー中（「人気」並び）とおすすめは、投稿時刻も status ID も時系列に並ばない。**時刻・ID の大小で近い投稿を推定するフォールバックは使えない**。
- 旧 #0 と旧 #1 の間に status ID を持たない article（プロモーション）が挟まる例があった。

### 設計判断

- **基準**: 更新直前の「先頭から広告・ID 無し・非表示を除いた最大 5 件」。更新した瞬間の DOM ではなく、**最後に先頭（`scrollTop ≤ 1` かつ `translateY(0px)` のセルが描画済み）にいたときのスナップショット**を使う。手動更新 `triggerReload(true)` は `scrollTop = 0` と同じ tick で取得を始め、その時点の仮想リストはまだ深い位置のセルしか描画していないため。
- **戻り先**: 基準 ID が隣接して（広告等を除いた並びで）基準内の順に 2 件続く最初の位置。新着の間へ移動した旧投稿（単独の基準 ID）は飛ばす。連続が無ければ最も下で見つかった単独の基準へ戻る。基準が 1 件だけなら単独一致で確定。
- **ボタン表示**: 先頭が基準に無い、または先頭が基準でもその直下が「基準内でより後ろの基準」でないとき。
- **閉じるボタン**: 戻るボタンの右隣に丸い「×」を置く（2 つをコンテナ `#mcx-return-to-last-read-container` にまとめ、表示/非表示はコンテナ単位）。押すと戻らずに消え、境目は消化扱いになる（次の更新で新しい基準を記録）。探索中は押せない。
- **消化**: ボタンで戻ったとき、閉じるボタンで閉じたとき、または**直前 1000ms 以内のユーザー入力（wheel/touch/mousedown/スクロール系キー）を伴うスクロール**で戻り先が画面に入ったとき。自前のスクロール（`scrollTop = 0`・探索）で消化・中断しないための条件。未消化の間は次の更新で基準を上書きしない。タブ名が変わったら破棄（タブ名が一時的に取れない `null` のときは破棄しない）。
- **更新の検知**: `window.__multiColumnX.triggerReload` をラップする。そのため `build_init_script` で **`auto_reload` より後ろに連結**する必要がある（Rust のテストで順序を検証）。
- **x.com 上の直接更新操作の検知**（2026-10-03）: アプリ経由でなくても、次の操作で `reload` を記録する。いずれも `recordReload()`（`triggerReload` のラップと共通）を呼び、`window` の capture 相・passive リスナーで X 自身のハンドラより先に動く。判定の純粋部分は `return_to_last_read_logic.ts`（`isRefreshClickTarget` / `isPullRefreshGesture` / `isRefreshShortcut`）。
  - 新着ピルのクリック: タイムライン内で投稿（`article`）を含まないセルの `button[type="button"]`（ユーザー欄を除く）。判定は `auto_reload.ts` と共通のハブ（`x_dom.ts`）にある。
  - 選択中タブの再クリック: `aria-selected="true"` かつ `aria-expanded` を持たない `div[role="tab"]`（`reselectTab` と同じ条件）。フォロー中タブは `aria-expanded` を持ち、クリックはドロップダウンを開くだけで更新ではないため対象外。未選択タブのクリックは更新ではなく、タブ切り替えとして既存の `tabChanged` が基準を破棄する。
  - プルダウン更新（モバイル）: 1 本指で先頭（`scrollTop <= 1`）から始まり先頭のまま終わり、下方向へ `PULL_REFRESH_MIN_DISTANCE_PX`（暫定 80px）以上、かつ縦移動が横移動より大きい `touchstart` → `touchend`。**80px は未計測の暫定値**。長すぎると基準が記録されずボタンが出ない。短すぎても新着が無ければボタンは出ない（`topUpdated` が判定する）ので、迷ったら短めに倒す。
  - 更新ショートカット: 修飾キー無しの `.`（X の「新しいポストを読み込む」）。`input` / `textarea` / `select` / `contenteditable` / `role="textbox"` の中では対象外。
  - **アプリ自身の更新との二重記録は `isTrusted` で弾かず、reducer の冪等性に任せる**。`auto_reload.ts` の合成 `.click()` もこれらのリスナーに届くが、`reload` は `anchorIds === null || consumed` のときしか記録されないため、同じ更新の 2 回目は無視される。
  - 探索中（`isAnySearching()`）・ホーム以外・設定 OFF のときは記録しない（`recordReload()` のガード）。設定 OFF の間に記録すると、後で ON にしたときに古い基準が残る。
  - 落とし穴: `touchstart` は `handleUserInput` により「直近のユーザー入力」として扱われる。そのためプルダウン直後の `scroll` で基準側の投稿が画面内に見えていると `targetSeenByUser` で消化され、ボタンは出ない（基準側が見えているので境目は分かる、という既存の消化ルールどおり）。結合テストで否定系を書くときは、基準側を画面外に置かないと「誤って記録されてもボタンが出ない」空振りのテストになる（実際に発生した）。
  - 実 X（Chrome・ログイン済み、2026-10-03）で確認済み: 判定関数をページに注入し capture 相のリスナーで記録した。`フォロー中`（選択中・`aria-expanded` あり）は判定 false、`おすすめ` は未選択時のクリックが false・選択中の再クリックが true（`isTrusted` true、クリック対象は内側の `span`）、ボディ上の `.` は true。クリック対象は内側の要素なので `closest()` での判定が必須。
  - 未確認（実機・実 DOM）: 新着ピル（検証時にピルが出ておらず未確認）、プルダウンの発火距離、`.` で X が実際に新着を読み込むフォーカス状態、Android でのピル・タブのタッチ操作が `click` として届くこと。
- **描画の差分更新**: ボタン・トーストの `textContent` などは値が変わるときだけ代入する。無条件に代入すると、自分の描画が共有 DOM 監視ハブ（`document.body` の childList+subtree）に拾われて再描画を呼ぶ無限ループになる（テストでハングして発覚）。

### 探索パラメータ（実測。変更時は再計測すること）

約 66 件下にある境目へ、先頭から探索した結果（ビューポート高さ 849px）:

| スクロール幅（× ビューポート高さ） | 待ち (ms) | 結果                             | 所要   |
| ---------------------------------- | --------- | -------------------------------- | ------ |
| 1.0                                | 80        | 正解（旧 #0）                    | 4.3 秒 |
| 1.0                                | 50        | 正解                             | 3.1 秒 |
| 1.5                                | 80        | 正解                             | 3.1 秒 |
| 2.0                                | 80        | **旧 #0 を飛ばして旧 #1 に着地** | 2.4 秒 |

- 採用値は 1.0 倍・80ms、上限 150 ステップ。末尾では `scrollHeight` の増加を最大 3000ms 待つ。単独の基準を見つけてから 30 ステップ以内に連続が見つからなければ打ち切る。
- 位置合わせは `scrollTop += rect.top - (div[role="tablist"] の bottom)` を 1 回代入するだけで、500ms 後もずれ 0（タブバー下端 53px）。
- ビルドしたスクリプトを実 X に注入した通し確認（リストタブ）: 更新で新着 2 件 → ボタン表示 → クリックで基準の 1 件目がタブバー直下（53px）に来て、ボタンが消えることを確認。

### 落とし穴

- `return_to_last_read_logic.ts` は `return_to_last_read.ts` からだけ import する。**複数のエントリから import したモジュールは Rollup が共有チャンク（`import` 文付き）として出力し、`include_str!` の単純連結が壊れる**。また `auto_reload.ts` は IIFE の副作用があるので import できない。そのため `extractStatusId` 相当の処理は複製している。
- 連結後の init script は 1 本のスクリプトなので、**トップレベルの `function` / `const` 名がファイル間で重複すると、後勝ちの上書き（function）や SyntaxError（const）になる**。複製した関数は別名にしている。
- Chrome の計測では、タブが背面（`visibilityState: hidden`）だと仮想リストが描画されず、スクロール系の計測が不正確になる。

### 未確認事項

- フォロー中タブでのボタン表示から戻り動作までの通し確認（検証時は新着が出なかった）、Android のボタン位置（`__mobileBottomInset`・スワイプバーとの重なり）、ヘッダー非表示設定時の上端位置、ライト/ダークでの見え方は手動テストで確認する。

## 写真閲覧後のスクロール位置復元（`return_to_last_read.ts` に統合）

旧 `scroll_pos_restore` モジュール（localStorage に写真 URL を保存し、500px ずつスクロールしてリンクを探す独自処理）は廃止し、`return_to_last_read.ts` に統合した（2026-10-03）。

- 設定は `scrollPosRestoreEnabled`（カラム設定）。「画像を縮小表示」が ON のときだけ UI に表示し、縮小を OFF にすると復元設定も false に書き換える。Rust 側でも `scroll_pos_restore_enabled && small_image_enabled` を実効値として config（`window.__multiColumnXConfig.scrollPosRestoreEnabled`）に渡す（旧データ保護）。注入は config 経由で、ボタン機能（`returnToLastReadEnabled`）とは独立。config は WebView 生成時の値で、設定適用での即時反映はしない（旧実装も同じ）。
- ホームで写真リンクをクリックしたとき `closest("article")` のステータス ID を保存し、写真 → ホームの遷移を検知したら `waitForTimelineReady`（100ms ポーリング・上限 5 秒、ホーム離脱 or ユーザー入力で中止）で表示を待って `searchReturnTarget([id])` で上端に合わせる。見つからなければ「前回の位置が見つかりませんでした」のトースト。
- 写真復元中は `photoRestoring` を立てて他機能と排他するが、`render()` の可視判定には混ぜない（「探しています…」ボタンを出さないため）。
- 未検証（実機）: X 実 DOM での article からの ID 取得、5 秒上限の十分性、ネイティブ WebView ごとの pushState/popstate の挙動。

## 動画の自動再生（`popup_video_autoplay.ts` / `mediaviewer_autoplay.ts`）

### document 生成時の inject で守ること（2026-11-03 の不具合）

- inject は document 生成時に走るため、その時点では `document.documentElement` / `document.body` が **null** のことがある。冒頭で `documentElement.hasAttribute(...)` のような属性ガードを書くと TypeError で即死する（`popup_video_autoplay.ts` が PC で動かなかった原因）。
- 多重起動防止は DOM 属性ではなく `window` 変数（`__mcxVideoAutoplayStarted` / `__mcxMediaviewerAutoplayStarted`）で行い、DOM の操作は body が出現してから始める。
- **jsdom では `documentElement` / `body` が常に存在するため、単体テストでは再現しない。** document 生成時に走る inject を書く・直すときは、`documentElement` / `body` を null にした状態で例外なく開始し、body 出現後に動き出す回帰テストを必ず書く。

### ポップアップ（PC）の実機 DOM（2026-11-03、WebView2 + CDP で確認）

- 初期表示には `video` 要素が無く、`button[data-testid="playButton"]` だけがある。playButton を click すると X が `video` を生成し、X 自身が `play()` する。
- 完了条件は「再生が確認できたこと」（`video` の生成だけでは完了にしない）。
- カルーセルでは playButton が複数ある。現仕様はメディア領域内の先頭のみ click する。

### ポップアップの裏ページと二重再生（2026-12-05、WebView2 + CDP で確認）

- ポップアップ（`/status/<id>/video/<n>`）には、X のメディアモーダル（`#layers` 内の `[aria-modal="true"]`）と、その裏の投稿詳細ページ（`main`）の両方が描画される。拡大表示のメディアは `[aria-modal="true"] [data-testid="swipe-to-dismiss"]` の中。モーダルの返信欄（広告カードなど）と裏ページの `article` にも再生ボタンがある。
- 自動再生が文書全体の先頭の再生ボタンを押していたため、モーダルの video の生成直後に裏ページの再生ボタンを押し、X が裏の動画を音ありで再生して音声が二重になった（実機 8 回中 7 回）。対象は `[data-testid="swipe-to-dismiss"]`（拡大表示のメディア領域）の子孫に限定している。`aria-modal` は条件にしない（下記の Android の構造のため）。
- X 自身は裏ページの動画を自動再生しない。モーダルのメディア領域は 1〜2 秒で描画される（10 秒の打ち切り内）。
- Windows の GIF・カルーセルのポップアップも `aria-modal` 内の `swipe-to-dismiss` に再生ボタンがある（2026-12-05 実機）。
- Android（エミュレータ Pixel 9 横向き、ポップアップ幅 923px、2026-12-05 CDP）ではポップアップがモーダルではなく全画面ページとして描画され、`main > [data-testid="swipe-to-dismiss"] > [data-testid="previewInterstitial"] > playButton`。`aria-modal` も裏の投稿ページも無い。当初 `aria-modal` を条件に含めたら Android で自動再生が止まった。

### モバイルの動画拡大表示（`mediaviewer_autoplay.ts`）

- モバイルでは動画タップ後にカラム内で X 標準の拡大表示（パス末尾 `/mediaviewer`。大文字小文字は区別しない）になる。モバイルのカラム init script にのみ、`video_control` の直後に連結する。設定項目は無く常に有効。
- 状態は mediaviewer に入るたびの「訪問」ごとに作り直す。訪問の同一性はパスを小文字化して比較する（X のパス書き換えで再開始しない）。対象の video は、画面内で見えている面積が最大のもの（`pickMostVisibleVideo`。全て面積 0 なら先頭）。playButton の click / `video.play()`（拒否時はミュートで再試行）を試み、再生確認後は何もしない。10 秒で打ち切る。タイムラインのインライン動画には触れない。
- DOM 監視は共有ハブ `window.__mcxDomObserver`（無ければ `MutationObserver`）と `popstate`。購読は常駐させ、各コールバックは `pathname` の比較だけで抜けるようにして軽量に保つ。
- `history.pushState` / `replaceState` のモンキーパッチはしない（他機能・X 本体との干渉を避けるため）。そのため、ハブも `popstate` も拾えない遷移は取りこぼす可能性がある。
- 同じ inject ファイル間は import できない（ES の複数エントリ・連結注入）ため、`isMediaViewerPath` は `video_control.ts` と同等のものを複製している。どちらかを変えたらもう一方も揃える。
- **実測結果（2026-11-03、Android エミュレータの WebView を CDP で実測）**:
  - 動画タップ後、パスは `/<user>/status/<id>/mediaviewer`（小文字）になり、約 100ms 後に `/mediaViewer`（V が大文字）へ書き換わる。大文字小文字を区別する判定だと書き換え後を拡大表示と認識できない。
  - `button[data-testid="playButton"]` は無い。`video` は 2 個（`[data-testid="videoComponent"]` 内、blob: ソース）で、1 つ目が現在のポストの動画（画面内）、2 つ目が次のポストの動画（画面のすぐ外）。X 自身が `play()` を何度も呼ぶ。
  - `video_control` も同じ正規表現でパスを判定しており、大文字パスを拡大表示と認識できず「最初の 1 回だけ通して直後に pause、以降の `play()` は握りつぶす」で X の再生を止めていた。これが再生されない主因だった。`isMediaViewerPath` を `i` フラグ付きにして解消した。
  - 修正後の再生確認は Android 実機での手動テストで行う。

## 広告の非表示（`hide_ad.ts` / `hide_ad_matcher.ts`）

### 判定の手がかり（2026-11-13、WebView2 + CDP、実アカウントで実測）

- 従来の `placementTracking` や `span` の完全一致「Ad」では拾えない広告パターンがおすすめタブに出る。ラベルは `span` ではなく `<a role="link">` 自体の本文「Ad from starlink.com」（`Ad from <広告主ドメイン>`）で、`placementTracking` は無い。
- 同じ広告の外部リンク（`a[href]`）には広告計測用の `twclid` クエリが付く（`utm_medium=paid` も併記）。表示言語に依存しない手がかりとして `twclid` も判定に使う。
- 判定は `span, a` の本文が `^Ad from\s+\S`（大小無視）に一致するか、外部リンクに `twclid` があるか。本文中の「Ad from」は前方一致のため誤判定しない。
- `twclid` はサンプル数が少ない（スターリンク／コルセア／アマゾン／ヤプリの広告で確認）。通常ポストの外部リンクには付かない前提。誤判定が報告されたら見直すこと。

### 落とし穴: inject のトップレベル宣言名は全ファイルで一意にする

- inject スクリプトは `mod.rs` で 1 本に連結して実行される。トップレベルの `const` / `function` の名前が他の inject と重複すると、再宣言の SyntaxError で**連結スクリプト全体が動かず、全カラムの注入（設定含む）が消える**。単体テストは各ファイル単独で動くため検出できない。
- 実例: `hide_ad_matcher.ts` を新設した際、トップレベルの `AD_TEXTS` が `return_to_last_read.ts` の同名と衝突した。matcher にはモジュール固有の接頭辞を付ける（`HIDE_AD_TEXTS` など）。
- 検出: `inject_concat.contract.test.ts` が、ビルド済み inject を連結して構文チェックする（`build:inject` 後に有効）。`mod.rs` に inject を追加したらこのテストの対象リストにも追加する。
- 実機で CDP から検証するときは `Page.reload` しない（注入済みの設定が消える）。アプリを再起動して確認する。

## Grok ボタンの非表示（`hide_grok_button.ts`）

全体設定 `hideGrokButtonEnabled` が ON のとき、各ポスト右上の Grok ボタン（日本語 UI: `aria-label="Grokのアクション"`）を隠す。JS の DOM 走査は書かず、専用の `<style id="multi-column-x-hide-grok-button">` に CSS を 1 本入れるだけ。

### 実 DOM で確認した事実（2026-11-23、デスクトップ Chrome 158・ログイン済み・日本語 UI / Android WebView は Chrome 153 を CDP で確認）

- ポスト内ボタンは `<button aria-label="Grokのアクション" role="button">` で、**`data-testid` が無い**。手がかりは `aria-label` と SVG `path` の `d`（全件同一で `M12.745 20.54l10.97-8.19…` から始まる）。
- ポスト外にも同じアイコンがある（左の Grok ドロワー `data-testid="GrokDrawerHeader"`、画像生成 `data-testid="grokImgGen"`）。**`article` に限定しないと誤って隠す**。ポスト外の Grok 関連 UI は残す方針。
- ボタンだけ隠せば親のラッパー `DIV` が 0×0 に潰れ、`caret`（もっと見る）など隣のボタンの位置は変わらない（隙間は出ない）。ラッパーまで隠す必要は無い。
- デスクトップ・Android とも同じセレクタで、ポスト内の Grok ボタンだけが `display:none` になり、返信・いいね・もっと見る・ブックマーク（`data-testid` 付き）は表示されたままだった。Android は 11 件すべてに同じ `aria-label`・SVG path があった。確認は一時 style を追加して直後に削除する形で、X の状態は変えていない。

### `:has()`（CSS）で隠す理由

- ユーザーが CSS 方式を選択した。ボタンの親を辿る JS の走査・MutationObserver での再判定が要らず、X の仮想リストが後からポストを描画しても CSS が自動で効く。
- `aria-label` は言語で変わるため、判定は言語非依存にする。`aria-label` に `grok` を含む（大文字小文字無視）**かつ** ボタン内 SVG の `path` の `d` が Grok ロゴで始まる、の両方を満たすものだけ隠す。片方だけでは隠さない（ラベルに Grok を含む別ボタン／Grok アイコンのラベル違いの誤判定を避ける）。

### `custom_css`（`applyCustomCSS`）に混ぜない理由

`applyCustomCSS`（Rust の起動スクリプトが呼ぶ）は style 要素を 1 つだけ持ち、呼ぶたびに中身を差し替える。そこへ Grok のルールを足すと一緒に消えるので、専用の style 要素にした。head から消された場合の作り直しは `custom_css.ts` と同じ（head の `childList` を監視し、100ms 後に再作成）。

### `:has()` のサポート状況

| 環境              | 対応                                                                                                                                                                                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows WebView2  | Chromium 105 以降（Evergreen なので現行は対応）                                                                                                                                                                                                                                                |
| Android WebView   | Chromium 105 以降。minSdk 24 だが WebView は Play で更新される。更新されていない古い端末のみ非対応の可能性。エミュレータの Chrome 153 では `CSS.supports('selector(:has(*))')` が `true`                                                                                                       |
| macOS (WKWebView) | Safari 15.4 以降 = macOS 12.3 以降。それより古い OS は非対応（`tauri.conf.json` に `minimumSystemVersion` 指定なし）                                                                                                                                                                           |
| Linux (WebKitGTK) | WebKit 本体は Safari 15.4 相当から対応。WebKitGTK 2.34.3 は**非対応と確認済み**。このプロジェクトは `webkit2gtk` を `v2_40` にピン留めしているため 2.40 以上なら対応のはずだが、**WebKitGTK の対応開始バージョンは公式資料で未確認**。Linux 実機での確認はリリース前チェックリストに入れてある |

非対応環境では `:has()` を解釈できないブラウザがルール全体を読み捨てるだけで、ほかの CSS・スクリプトには影響しない。**ボタンが隠れず従来どおり表示されるだけ**で、安全側に倒れる。

### 未確認事項

- **英語 UI の Grok ボタン（`aria-label` は `Grok actions` と想定）は実画面で未確認**。`?lang=en` はログイン済みでは効かず、ログアウト状態のポストには Grok ボタンが出ない。アカウントの言語は変更しない方針のため、言語非依存の判定（`aria-label` に grok を含む＋SVG path）で担保し、実画面の確認はリリース前チェックリストに回している。Android の英語 UI も同様に未確認。
- 設定を ON にした実カラムでの消去（Android・Linux を含む）は、リリース前チェックリストで確認する。

### 不採用案

- **JS で DOM を走査して隠す**: CSS 方式を選んだため。監視・再スキャンの処理が増える。
- **ボタンのラッパー `DIV` まで隠す**: 実測でボタンだけ隠せば 0×0 に潰れ、隙間が出ないため不要。
- **`custom_css` の文字列にルールを足す**: 上記のとおり、カスタム CSS の実行時の差し替えでルールが消える。

## 動画ダウンロード（デスクトップのカラム `video_long_press_menu.ts`）

- 進捗は、Rust（`video_download.rs` の `ProgressEmitter`）が要求元の WebView へ eval で `window.__mcxOnVideoDownloadProgress(…)` を呼んで知らせる（`notify_page`）。受け口はカラムでは `video_long_press_menu.ts`、ポップアップと投稿ウィンドウでは `popup_toolbar.ts` が定義し、同じページに両方は入らない。**Tauri のイベントは使わない**（理由は `architecture-overview.md`「X のページも信頼しない」）。
- 保存ダイアログのキャンセルは Rust がイベントを出さず `Ok(())` で終わるため、トーストは出ない。開始前エラーは invoke の reject でのみ通知される（失敗トースト + `console.error`）。ダウンロード中のエラーは失敗イベントと reject の両方が来るため、失敗イベント受信済みなら reject 側はトーストを上書きしない。新しい進捗のたびに自動消去タイマーを解除する。
- トーストは `textContent` を直接設定する。`__mcxI18n.apply` は key しか記録せず、言語切替の再適用で `{file}` `{percent}` が補間されなくなる。`pointer-events: none` で操作を妨げない。inject は X ページ内 DOM のため rem 規約は適用しない（px）。
- 文言は popup と共通の `popupToolbar.download.*` を再利用する。`formatLongPressDownloadText`（`video_long_press_menu.ts`）と `formatVideoDownloadProgressText`（`popup_toolbar.ts`）はファイル間 import できないため複製で、変更時は両方を同期する。

## メディアのポップアップの送信経路（`image_popup.ts` / `video_long_press_menu.ts`）

- ブリッジ経由では送信元カラムの特定と URL 検証をネイティブ／Rust 側で行うため、JS は `{ type: "openMediaPopup", url }` だけを送る。
- 有効判定は `isMediaPopupEnabled`（長押し側は `isLongPressMediaPopupEnabled`。inject 間は import できないため独立実装で、`media_popup_gate.contract.test.ts` が一致を検査する）。mobile の config にだけ付く `mediaPopupRequiresMultiColumn` でプラットフォームを明示判定し、Android は「設定 ON かつブリッジ有り かつ複数カラム表示中」のときだけ有効。**ブリッジが無いときは横取りしない**。1 列表示では長押しメニューの「動画をポップアップで表示」項目も出さない。
- 動画サムネイル（再生ボタン外）のタップ横取りは Android のみ。実 DOM の知見・不採用案は `android-notes.md` を参照。

## 狭い画面へ切り替えた後のレイアウト補正（`mobile_area_hide.ts`、Android）

### 事象

x.com を広い幅で読み込んだ後に狭い幅へ切り替えると（折りたたみ端末を内側の画面で起動し、カバー画面で開き直すなど）、タイムラインの先頭が固定タブの下に潜る。ヘッダー非表示 OFF でも起きる。

### 実測値（2026-11-28、Pixel_9 エミュレータ・Android WebView Chrome 153）

- `header[role="banner"]` と `main` の親要素に `flex-direction: row`（`display: flex`）が残る。
- header は main を押し下げる余白の役目だが、横並びでは幅 0 の箱になる（`w=0 h=53`）。main は `y=0`。
- 下記の対処の CSS を当てると main は `y=53` になり解消する。

### 対処

`<style id="multi-column-x-narrow-layout-style">` を 1 本挿入し、BottomBar にナビゲーションがある間（`body:has([data-testid="BottomBar"] [role="navigation"])`）だけ、`header[role="banner"]` と `main` を直接の子に持つ親要素を `flex-direction: column !important` で縦並びに戻す。設定値（ヘッダー非表示など）には依存しない。再現手順: `.claude/skills/autonomous-manual-test/procedures.md`。

- CSS のセレクタは inject に直書きしており、`headerCustomizerTypes.ts` の `BOTTOM_BAR_NAVIGATION_SELECTOR` との一致は `mobile_area_hide.test.ts` で確認している。
- 当方の inject がこの事象に関与しているかは未切り分け（素の x.com は未確認）。

## ポップアップ下部バーの領域確保（`popup_toolbar_space.ts`）

ポップアップ／投稿ウィンドウの下部バー（高さ 40px）に、X の下端固定の部品が隠れないようにする。判定条件と設計判断は [compose-popup-topbar-notes.md](compose-popup-topbar-notes.md)「下部バー分の領域確保」を参照。

### 実 DOM で確認した事実（2026-11-29、Windows の WebView2 + CDP）

- **X は下端基準の `fixed` を多用する**。
- 補正前にバーの裏へ隠れた部品:
  - 画像の拡大表示の返信・リポスト・いいねの列（`#layers` 内の `fixed` の `role="group"`）
  - 幅 412 の下部タブバーと、画像ビューアの操作列
  - 幅広の左メニュー下端のアカウントメニュー
  - チャット / Grok ドロワー（画面下端に置かれた高さ 0 の `fixed`）
- 補正後は、幅 1805x1314 と幅 412x800 の両方で、下端 40px に残る固定部品は無かった。
- 幅 412 は CDP のビューポート指定によるもので、**Android 実機・エミュレータの結果ではない**。
- 負荷: ホーム（約 2949 要素）を約 6 秒スクロールして、判定の `getComputedStyle` は合計約 29ms、long task は 0 件。
- 末尾の余白（`body::after`）の実測と対処。X のページには足さないことにした（ユーザー確認済み）。通常の流れのページ（`body` が伸びる）では効くため、X 以外のホストには足し続ける。
  - ツイート詳細: `scrollHeight` は余白の有無にかかわらず 2218。X は `body` がビューポート高に固定されていて、余白が末尾の表示に効かない。
  - 設定（`/settings/content_you_see`）: 余白ありの 1354 が、無しで 1314。投稿ウィンドウと同じく、40px の余分なスクロールが増えるだけだった。
  - `/ja/tos`: 余白ありの 21586 が、無しで 21546。X 上でも通常の流れのページで余白が効いていたが、X は一律で外した。余白を外した後も、末尾まで送った最下部の文字（下端 1266px）はバー（上端 1274px）より上だった。投稿ウィンドウ（580px）と設定は余分なスクロールが無くなった。

## 画像ぼかしの切替ボタンと長押し（`blur_image.ts`）

ぼかしの解除・再適用は、各メディア左上の切替ボタンで行う。長押しでは切り替えない（Android の長押しを拡大表示に使うため）。

### 切替ボタン

- ボタンは **ぼかし対象の親要素（host）1 つにつき 1 つ**。`tweetPhoto > previewInterstitial` や `card.wrapper > previewInterstitial` の入れ子は同じ host を指すので、host 単位にすると重複しない。押した host の対象だけを切り替え、同じ画像は他の場所も状態が揃う（解除状態のキーは画像 URL の `pathname` から拡張子を除いたもの。サイズ指定の違いを吸収する。`media_preview_target.ts` の `mcxPreviewMediaKey` の複製）。
- `click` は `window` の capture で受けて `preventDefault` + `stopImmediatePropagation` する。`image_popup.ts` / `video_control.ts` は `document` の capture で `click` を拾うため、ボタン側のリスナーでは止められない。中クリックは `auxclick` と中ボタンの `mousedown` を打ち消す（ボタンは写真やリンクの `a` の内側にある）。
- `mouseup` / `pointerup` / `touchend` は止めない。メディアで押してボタンの上で離したときに、メディア側の長押しタイマーを取り消せなくなる。
- ボタンは `button[type="button"]` で、`article` の無いセルにあると「新着を読み込むボタン」の判定に当たりうる。該当する判定（`auto_reload.ts` / `refresh_loading_logic.ts` / `return_to_last_read_logic.ts`）と、写真閲覧の記録（`return_to_last_read.ts`。同じ `window` capture に先に登録されるため `stopImmediatePropagation` で止まらない）は `data-mcx-blur-toggle` を除外する。**ぼかし対象の中にボタンや `a` を判定する処理を足すときは、このボタンを除外すること。**
- ボタンの中身は状態が変わったときだけ書き換える。毎回差し替えると、自身の `childList` の変化で再走査が続く。
- **再生画面（メディアを開いた全画面）に大きく表示中のメディアは、ぼかしも切替ボタンも出さない**（`isViewerMedia`）。全画面では左上の切替ボタンが X の閉じるボタンと重なる。
  - 条件は、旧 DOM の `swipe-to-dismiss` / `vss-scroll-view` の内側か、`isMediaViewerOpen()`（URL と `div[role=dialog]`）のときの dialog の内側。再生画面に並ぶ返信などの投稿（`article` / `[role=article]` の内側）のメディアは対象のまま。裏のタイムラインも変えない。
  - Android の実 DOM（2026-12-22）: URL は `/<user>/status/<id>/mediaviewer?source=home`、`div[role=dialog] > main > section > …` に動画が 3 本（前後の動画）並び、いずれも `article` の外。裏の `main` の `article` に元の動画が残る。
  - URL が変わる前に走査されると dialog の動画がいったんぼかされる。次の走査で、このスクリプトが付けた動画の `filter` とボタンだけを戻す。走査のきっかけは DOM の変化なので、URL だけが変わった場合は次の DOM 変化まで残る。

x.com の実 DOM（2026-12-05、PC の Chrome）:

- ぼかし対象の親要素は `position: absolute` でメディアと同じ大きさ（投稿の画像、引用内の 99px 角の画像、大きいリンクカード、再生前の動画）。右上には X 側の要素があり（センシティブ表示の非表示ボタン等）、切替ボタンと重なるため左上に置く。
- 動画は再生を始める（再生ボタンを押す・X の自動再生）と、`previewInterstitial`（サムネイル）が `videoPlayer > videoComponent`（`<video>`）に作り替えられ、サムネイルのぼかし対象は DOM から削除される。そのままだと再生部品にぼかしが掛からず、**自動再生でぼかしが外れる**。そこで **再生部品 `div[data-testid="videoPlayer"]` 自身もぼかし対象**にしている（`isBlurTarget` が 1 本の判定で、`getBlurTargets` / `getHostTargets` / `hasBlurredTarget` / `removeOrphanToggles` もこれを使う）。
  - 切替ボタンの host は対象の `parentElement`（`videoPlayer` の親）。置き換わると古い host のボタンは `removeOrphanToggles` が取り除き、新しい host に 1 つだけ付く。
  - 実 DOM（2026-12-12、Linux の WebKitGTK、X の実 DOM）: 再生前の動画は `tweetPhoto > … > placementTracking > videoPlayer` で、**`videoPlayer` の内側にサムネイルの overlay（背景画像の div + opacity 0 の `IMG` + 再生ボタン）が入る**。`placementTracking`（`videoPlayer` の親）は `position: absolute` で `videoPlayer` と同じ大きさ。切替ボタンはこの親側に付き、左上 +4,+4 の 28x28。この版には `previewInterstitial` が無く、`videoPlayer` が `tweetPhoto` の内側にある。再生が始まると overlay が消える。
  - **`videoPlayer` の内側のサムネイル（`closest('[data-testid="videoPlayer"]')` がある背景画像 div）はぼかし対象から除外する**（`isBlurTarget`）。外側の `videoPlayer` 自身が既にぼかされるため、対象にすると (1) overlay の背景 div と `videoPlayer` の両方に `blur` が掛かって二重にぼける、(2) 切替ボタンが overlay の背景 div の親（`videoPlayer` の内側。`videoPlayer` の `filter` の内側で実質見えない）と `placementTracking`（`videoPlayer` の親）の 2 つになる。`videoPlayer` の外にある従来のサムネイル（`previewInterstitial` / `tweetPhoto` 直下の背景 div）は従来どおり対象で、サムネイルで解除してから再生部品に置き換わっても解除のまま。
  - overlay を除外した再生前の動画の解除状態は `videoPlayer` 自身のキー（`video[poster]` があればその URL、無ければ要素ごとの識別子）で持つ。`videoPlayer` 要素は再生開始（overlay の消滅）をまたいで連続するため、解除したまま再生が始まっても解除のままでボタンは 1 つ。ただし poster が無い状態で解除し、その後 `video[poster]` が付くとキーが変わり、ぼかしに戻る（未対応・未確認）。
  - 解除状態のキーは、サムネイルが背景画像 URL、再生部品が内側の `video[poster]` の URL（どちらも `pathname` から拡張子を除いたもの）。サムネイルで解除していれば、再生部品に置き換わっても解除のまま。poster が無い・URL が解釈できない再生部品は要素ごとの識別子（`WeakMap`）で扱い、その要素だけ解除・再適用できる。`poster` が後から付く・変わる場合に備え、`MutationObserver` の `attributeFilter` に `poster` を入れている。
  - 走査の入口（`tweetPhoto` / `card.wrapper` / `previewInterstitial`）の外にある `videoPlayer` も `document.body` から別途拾う。**`videoPlayer` を入口（`attachInteraction` 対象）にはしない**: `attachInteraction` が `contextmenu` / `dragstart` を打ち消し、`context_menu.ts` / `video_long_press_menu.ts` と干渉するため。入口の外の再生部品には長押し（`attachLongPress`）だけを付け、ぼかしたまま離したときのクリックを打ち消す。入口の内側の再生部品は入口の長押しが効く。
  - `media_preview_target.ts` の `mcxPreviewIsMosaicked` は、再生部品の inline `filter` に `blur(` があるときもぼかし中とみなし、拡大表示の対象外にする（[media-preview-notes.md](media-preview-notes.md)）。
- 未確認: Android の実 DOM、画像が左にある小さいリンクカード、GIF の自動再生中、閲覧警告で隠れたメディア。

### 長押し後の click の打ち消し

ぼかしたメディアを 0.5 秒以上押して離しても、ポップアップ・画面遷移・再生が起きないようにする。指やボタンを離すと `click` が発生し、`mouseup` / `touchend` の抑止では止まらず、`image_popup.ts` は `document` の capture で `click` を拾うため、長押し成立時に `window` の capture で打ち消す。解除済みのメディアでは打ち消さない。

- 打ち消すのは長押しした画像要素に関係する `click` だけ（`root.contains(t) || t.contains(root)`。後者は画像の外で離して共通祖先に `click` が出る場合）。自動更新などのプログラム `click` は通し、打ち消しを消費しない。
- 解除は、対象の `click` を打ち消したとき、次の `pointerdown`、または離してから（`mouseup`（左ボタン）/ `touchend` / `touchcancel` / `pointercancel`）400ms 後。
- 打ち消しの状態は IIFE 全体で 1 つだけ持ち、同時に有効な打ち消しは 1 つだけにする（次の長押しが成立したら、前の打ち消しを解除してから登録する）。
- 同じ `window` capture に先に登録された `return_to_last_read.ts` の写真リンク処理は、打ち消す `click` でも動く。

x.com の実 DOM（2026-12-05 確認）: 画像の `tweetPhoto` は `a[href=/<user>/status/<id>/photo/N]` の内側にある。`previewInterstitial` は、投稿の動画では `tweetPhoto` の内側、リンクカードの動画では `card.wrapper` の内側にあり、内側と外側が同じぼかし対象を共有する。

Android（エミュレータ横向き 2 列、2026-12-05 実機 CDP、デバッグビルド）のタイムライン動画でも `tweetPhoto` > `previewInterstitial` の入れ子で、両方が同じぼかし対象を含んでいた。`tweetPhoto` に包まれず自身がぼかし対象を持つ `previewInterstitial` は未観測。動画の長押しで観測したイベントは `touchstart` → `contextmenu` → `touchend` で、`touchcancel` を伴う経路は画像でのみ観測した。

入れ子では両方の要素に長押し操作が付く。1 回の押下（`mousedown` / `touchstart` イベント）は、伝播で最初に受け取る最も内側の要素だけが長押しとして受け付ける（受付済みのイベントを `WeakSet<Event>` で覚える）。内側の要素から外側の要素へポインターが出ると、内側の `mouseleave` で長押しが打ち消され、外側はその押下を受け付けていないため成立しない。

## 右クリック・長押しメニューの配置（`context_menu.ts` / `video_long_press_menu.ts`）

- 配置計算は `computeContextMenuPosition` と `computeLongPressMenuPosition` の複製（inject 間は import できないため）で、`context_menu_position.contract.test.ts` が一致を検査する。変更時は両方を揃える。
- はみ出す軸は反転し、反転しても収まらなければ表示域内へ寄せる。
- 表示域は `document.documentElement.clientWidth / clientHeight` を使う。Windows の WebView2 のカラムは 15px のスクロールバーを持つ（2026-12-05 実測: 幅 350px のカラムで `innerWidth` 350 / `clientWidth` 335）。
- メニューは `width: max-content` と `max-width: 100%` を併用する。`width` が `auto` のままだと、`position: fixed` 要素の使える幅が「表示域 − left」に縮み、反転せずに折り返す。
