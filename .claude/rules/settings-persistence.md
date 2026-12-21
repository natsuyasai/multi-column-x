---
paths:
  - "src-tauri/src/lib.rs"
  - "src-tauri/src/commands/settings*.rs"
  - "src-tauri/src/commands/backup/**"
  - "src-tauri/src/commands/account.rs"
  - "src-tauri/src/commands/webview/column.rs"
  - "src-tauri/src/commands/webview/popup_bounds.rs"
  - "src/store/useAppStore.ts"
  - "src/services/backup.ts"
  - "src/lib/backupRestore.ts"
  - "src/lib/dataDirectoryGuard.ts"
  - "src/hooks/useBackupFlow.ts"
  - "src/hooks/usePendingDataDirectoryCleanup.ts"
  - "src/components/AppSettingsPanel/BackupTab.tsx"
---

# 設定の永続化・バックアップ・データフォルダの削除

- `Store::save` を直接呼ばず `save_store_atomically` を使う。`lib.rs` の `setup` 冒頭の「復旧 → 自動保存無効のストア登録」の順序を崩さない。詳細: `docs/development/settings-file-crash-safety-notes.md`
- バックアップの出力は `BackupGlobalSettings` のホワイトリスト。`GlobalSettingsData` に項目を足したら、含めるかを判断する（キー集合テストが失敗して知らせる）
- 復元は `apply_restore`（退避 → 置換 → `save_store_atomically` 1 回）。復元中は `restoreInProgress` が自動保存・自動更新・アカウント追加／再認証を止める。詳細: `docs/development/backup-restore-notes.md`
- `delete_account_data` の許可パス（`account.rs` の `is_safe_deletable_data_dir`）を広げるときは、拒否パターンのテストを必ず足す。詳細: `docs/development/external-column-data-cleanup-notes.md`
- 並行保存・復元の排他を変えたら `verify-settings-persistence` / `verify-restore-cleanup` スキルで検証する
