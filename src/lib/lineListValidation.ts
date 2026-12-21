// src/lib/lineListValidation.ts
// 行リスト入力（NGワード / ホワイトリスト / リポスト非表示ユーザー）の
// parse・validate（Tauri 非依存の純粋関数）。

import type { AppTFunction } from "@/i18n/types";
import { validateNgWordLines } from "./ngWordPattern";
import { parseUserIdLines, validateUserIdLine } from "./repostHiddenUserId";

export type LineListParseResult =
  | { kind: "valid"; values: string[] }
  | { kind: "invalid"; error: string };

function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
}

/** NGワード / ホワイトリスト形式（1行1ワード・/正規表現/flags 可）の入力を解析・検証する。 */
export function parseAndValidateWordLines(
  text: string,
  t: AppTFunction,
): LineListParseResult {
  const values = splitLines(text);
  const error = validateNgWordLines(values, t);
  return error ? { kind: "invalid", error } : { kind: "valid", values };
}

/** リポスト非表示ユーザー（1行1ID）の入力を解析・検証する。最初の不正行のエラーを返す。 */
export function parseAndValidateUserIdLines(
  text: string,
  t: AppTFunction,
): LineListParseResult {
  const values = parseUserIdLines(text);
  const error =
    values.map((id) => validateUserIdLine(id, t)).find((e) => e !== null) ??
    null;
  return error ? { kind: "invalid", error } : { kind: "valid", values };
}

export type DraftListsValidation =
  | { kind: "valid"; ngWords: string[]; repostHiddenUserIds: string[] }
  | {
      kind: "invalid";
      /** 最初に不正だった入力欄（NGワード → リポスト非表示ユーザーの順に検証する） */
      field: "ngWords" | "repostHiddenUserIds";
      error: string;
    };

/**
 * アプリ設定の NGワード・リポスト非表示ユーザーID入力を順に検証する。
 * NGワードが不正なら、リポスト非表示ユーザーは検証せずに NGワードのエラーを返す。
 */
export function validateDraftLists(
  ngWordsText: string,
  repostHiddenUserIdsText: string,
  t: AppTFunction,
): DraftListsValidation {
  const ngWords = parseAndValidateWordLines(ngWordsText, t);
  if (ngWords.kind === "invalid") {
    return { kind: "invalid", field: "ngWords", error: ngWords.error };
  }
  const repostHiddenUserIds = parseAndValidateUserIdLines(
    repostHiddenUserIdsText,
    t,
  );
  if (repostHiddenUserIds.kind === "invalid") {
    return {
      kind: "invalid",
      field: "repostHiddenUserIds",
      error: repostHiddenUserIds.error,
    };
  }
  return {
    kind: "valid",
    ngWords: ngWords.values,
    repostHiddenUserIds: repostHiddenUserIds.values,
  };
}
