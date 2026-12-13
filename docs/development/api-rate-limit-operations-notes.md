# API レート制限モニター 開発ノート

X内部API（GraphQL / v1.1）のレスポンスヘッダから読むレート制限情報を、ツールバーのポップオーバーに出す機能の記録。仕様の背景をここにまとめる。

## レート制限ヘッダ3種

出典: X公式 https://docs.x.com/x-api/fundamentals/rate-limits

X内部APIのレスポンスヘッダ、以下3種を見る:

- `x-rate-limit-limit`: 現在のウィンドウで許可されるリクエスト総数
- `x-rate-limit-remaining`: ウィンドウ内で残り実行可能なリクエスト数
- `x-rate-limit-reset`: ウィンドウがリセットされるUnixタイムスタンプ

ウィンドウの長さ、通常15分。ただし一部エンドポイントは24時間、あるいは秒単位のものもある。一律とは限らぬ、注意必要。

## severity判定ロジック

判定は `src/lib/apiRateLimit.ts` の `getRateLimitSeverity` が担当。remaining/limitの比率で決まる:

- 比率 5% 未満 → `critical`（赤表示）
- 比率 20% 以下 → `warning`（黄表示）
- それ以外 → `normal`

`limit` が0以下（不正値・未取得）の場合はゼロ除算回避のため `normal` 扱い。判定不能というだけで、正常を意味するわけではない。誤読注意。

## bucketKey（operationName）一覧

出典: 非公式リバースエンジニアリングドキュメント apidance.pro（https://doc.apidance.pro/）、trevorhobenshield/twitter-api-client（https://github.com/trevorhobenshield/twitter-api-client）。X公式の完全な仕様書は無く、コミュニティ調査ベースの情報である点、留意すること。

個別の説明文の実体は `src/locales/{ja,en}/rateLimit.json` の `buckets.<id>.description`、bucketKey と辞書 ID の対応表は `src/constants/apiRateLimitLabels.ts`（`API_RATE_LIMIT_BUCKET_IDS`）。コードが正なのでここには一覧を置かない。

## 非公開・未確認のoperationName

`ProfileSpotlightsQuery` と `isEligibleForVoButtonUpsellQuery`、X社内部API非公開仕様のため詳細不明。実測でoperationNameとレート制限ヘッダの存在は確認できるが、用途は名称からの推測に留まる。断定は避けること。

## 未知operationNameへの対応方針

未知のbucketKeyが来た場合、`getApiRateLimitLabel` はbucketKeyをそのままフォールバック表示する設計（`getApiRateLimitDescription` は `undefined` を返し、`ApiRateLimitIndicator` 側は説明文の要素自体を出さない）。X側の内部API仕様変更に強くするため、辞書の完全網羅は目指さない方針（`src/constants/apiRateLimitLabels.ts` 冒頭コメント参照）。新しいoperationNameを実測したら随時追加すればよい、必須作業ではない。

## accountId 解決は Rust 側に一元化している

カラム WebView（`column-`）だけでなく常駐コンポーズウィンドウ（`compose-`）の `CreateTweet` も記録するため、label から accountId への解決はフロントではなく Rust 側で行う（フロントで `columns.find` する方式だと、カラムでない `compose-` が解決できず記録が消える）。

- `report_api_rate_limit`（desktop）と `report_api_rate_limit_from_android`（Android の JNI ブリッジ経由）は、どちらも `emit_api_rate_limit_resolving_account` で解決する。解決は純粋関数 `resolve_account_id`（`AppState.registry` → 無ければ `AppState.compose` → 無ければ `None`）。
- 解決は純粋関数 `resolve_account_id`。まず `AppState.registry`（`WebviewRegistry`。カラム・ポップアップ系の label→account_id 台帳）、無ければ `AppState.compose`（常駐コンポーズの `ComposeSession`）、どちらにも無ければ `None`。
- `registry` → `compose` の順に同じブロック内で両方ロックして渡す。**この順序でしか 2 つの Mutex を取らない**（逆順で取る箇所を作るとデッドロックする）。
- emit する `webview-api-rate-limit` イベントの payload に `accountId`（解決できなければ `null`）が乗り、フロントは `null` なら記録しない。

## 自動更新の自動停止とは別経路

自動更新の自動停止（タイムライン取得の残り 5% 未満・429・403）は、このモニターの報告を使わず、inject の `report_timeline_response` という別の報告経路で動く。モニターを OFF にしても自動停止は働く。アカウントの解決は同じ `resolve_account_id` に揃えている。詳細は `auto-reload-throttle-notes.md`。
