---
paths:
  - "src/index.css"
  - "src/lib/theme.ts"
  - "src/hooks/useTheme.ts"
  - "src/lib/reauthIdentity.ts"
  - "src-tauri/src/commands/account.rs"
  - "src/services/updater.ts"
  - "src/hooks/useAppUpdater.ts"
  - "src-tauri/src/commands/update.rs"
  - "scripts/updater-test/**"
  - ".github/workflows/release.yml"
---

# リリース CI・自動更新・テーマ切替・再認証

- 着手前に `docs/development/release-theme-reauth-notes.md` を読む（意図的にスコープ外とした判断・落とし穴）
- リリースを作らずに更新を試験する仕組みは `updater-test` スキルと `docs/development/updater-test-notes.md`。本番の updater 設定は契約テストで固定している
- `src/index.css` の配色トークンを変えたら、Android の `SwipeBarOverlayView.kt` の同じ色も更新する（`swipeBarColors.contract.test.ts` が検査する）
