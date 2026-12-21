---
paths:
  - "src/lib/autoReload*.ts"
  - "src/services/autoReloadScheduler.ts"
  - "src/services/columnReload.ts"
  - "src/services/reloadAllGate.ts"
  - "src/hooks/useAutoReload*.ts"
  - "src/lib/apiRateLimit.ts"
  - "src/constants/apiRateLimitLabels.ts"
  - "src/components/ApiRateLimitIndicator/**"
---

# 自動更新の頻度抑制・API レート制限モニター

- 全カラムの自動更新は `src/services/autoReloadScheduler.ts` が 1 か所で管理し、判定は `src/lib/autoReloadScheduler.ts` の純関数で行う。数値は後者の定数 1 か所に置く
- **手動更新の入口は `reloadColumnOrRecreate`（`src/services/columnReload.ts`）を必ず通す**（待ち時間の振り直しがここにある）
- 毎秒変わる表示用の状態は `useAutoReloadStore` に置き、`useAppStore` には置かない
- 自動停止の入力は inject の `report_timeline_response`（レート制限モニターの設定とは独立）
- カラムを一斉に作成・読み込み直す処理は 1 秒間隔の直列で行う

詳細: `docs/development/auto-reload-throttle-notes.md`。レート制限モニターの bucketKey・severity 判定: `docs/development/api-rate-limit-operations-notes.md`
