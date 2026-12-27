// バックアップの読み込みが受け付ける文字数の上限。超えた値を保存すると、書き出したバックアップに含められない。
// Rust 側の対応定義: src-tauri/src/commands/backup/format.rs の MAX_*

/** アカウント名・プリセット名 */
export const NAME_MAX_LENGTH = 100;
/** カスタム URL・外部サイトの URL */
export const URL_MAX_LENGTH = 2048;
/** ホームのタブ名・検索クエリ・リスト ID */
export const COLUMN_TEXT_MAX_LENGTH = 500;
