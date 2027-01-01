// src/lib/backupRestore.ts
// バックアップの復元ロジック（Tauri / React 非依存の純粋関数）。
// 紐づけの初期候補・実行可否・件数集計・accountId の差し替え・id 再採番・グリッド正規化・エラー文言を扱う。
import type { AppTFunction } from "@/i18n/types";
import { isExternalColumn } from "@/lib/columnKind";
import { normalizeOrder } from "@/lib/columnOrder";
import { validateNgWordLines } from "@/lib/ngWordPattern";
import { validateUserIdLine } from "@/lib/repostHiddenUserId";
import type { Account, Column, ColumnPreset, GlobalSettings } from "@/types";

/** バックアップに含まれる端末非依存の globalSettings（windowBounds・削除待ち一覧・動画デコード・ネイティブ描画・カラムの休止の端末依存設定を除く） */
export type BackupGlobalSettings = Omit<
  GlobalSettings,
  | "windowBounds"
  | "pendingDataDirectoryDeletions"
  | "hardwareVideoDecodeEnabled"
  | "h264DownloadPromptDismissed"
  | "linuxNativeWaylandEnabled"
  | "columnSuspendEnabled"
>;

export interface BackupAccount {
  backupAccountId: string;
  label: string;
  color: string;
  xUserId?: string;
}

/** read_backup が返す、検証済みのバックアップ内容 */
export interface BackupContent {
  accounts: BackupAccount[];
  columns: Column[];
  globalSettings: BackupGlobalSettings;
}

/** バックアップ内アカウント ID -> 復元先アカウント ID（null は「復元しない」） */
export type RestoreMapping = Record<string, string | null>;

/** apply_restore に渡す復元内容（紐づけ・再採番・グリッド正規化済み） */
export interface RestorePayload {
  columns: Column[];
  globalSettings: BackupGlobalSettings;
}

export interface RestoreSummary {
  restore: number;
  skip: number;
}

const isExternal = isExternalColumn;

/**
 * X ユーザー ID が双方に設定されていて一致する復元先アカウントを初期候補にする。
 * 片方でも未設定なら候補なし(null)。同じ ID の復元先が複数あれば一覧順で最初を選ぶ。
 */
export function suggestMapping(
  backupAccounts: BackupAccount[],
  targets: Account[],
): RestoreMapping {
  const mapping: RestoreMapping = {};
  for (const backup of backupAccounts) {
    const match = backup.xUserId
      ? targets.find((t) => t.xUserId && t.xUserId === backup.xUserId)
      : undefined;
    mapping[backup.backupAccountId] = match ? match.id : null;
  }
  return mapping;
}

/**
 * 紐づけが 1 件以上あるときだけ復元を実行できる（紐づけ忘れでカラムを失わないため）。
 * アカウントを含まないバックアップは紐づけるものが無いので、外部カラムがあれば実行できる。
 */
export function canExecuteRestore(
  content: Pick<BackupContent, "accounts" | "columns">,
  mapping: RestoreMapping,
): boolean {
  if (content.accounts.length === 0) return content.columns.some(isExternal);
  return Object.values(mapping).some((target) => target != null);
}

/** 複数のバックアップ内アカウントが割り当てられた復元先 ID（警告表示用） */
export function findSharedTargets(mapping: RestoreMapping): string[] {
  const counts = new Map<string, number>();
  for (const target of Object.values(mapping)) {
    if (target == null) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id);
}

/** 紐づけ画面の各行に出す、バックアップ内アカウント別のカラム数（外部カラムは含めない） */
export function countColumnsByBackupAccount(
  columns: Column[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const column of columns) {
    if (isExternal(column)) continue;
    counts[column.accountId] = (counts[column.accountId] ?? 0) + 1;
  }
  return counts;
}

/** 確認画面の「復元されるカラム N 件 / スキップ M 件」。外部カラムは常に復元側 */
export function countRestoreSummary(
  columns: Column[],
  mapping: RestoreMapping,
): RestoreSummary {
  let restore = 0;
  let skip = 0;
  for (const column of columns) {
    if (isExternal(column) || mapping[column.accountId] != null) {
      restore += 1;
    } else {
      skip += 1;
    }
  }
  return { restore, skip };
}

/**
 * グリッド配置を詰める。
 * 1. gridCol を昇順に 1..k へ詰める  2. 各列内の gridRow を 1..m へ詰める  3. order を振り直す
 * 入力の並び順は保つ。
 */
export function normalizeGridPositions(columns: Column[]): Column[] {
  const colIndex = new Map<number, number>();
  [...new Set(columns.map((c) => c.gridCol))]
    .sort((a, b) => a - b)
    .forEach((col, i) => colIndex.set(col, i + 1));

  const rowIndex = new Map<string, number>();
  const byCol = new Map<number, Column[]>();
  for (const column of columns) {
    byCol.set(column.gridCol, [...(byCol.get(column.gridCol) ?? []), column]);
  }
  for (const group of byCol.values()) {
    [...group]
      .sort((a, b) => a.gridRow - b.gridRow)
      .forEach((column, i) => rowIndex.set(column.id, i + 1));
  }

  return normalizeOrder(
    columns.map((c) => ({
      ...c,
      gridCol: colIndex.get(c.gridCol) ?? c.gridCol,
      gridRow: rowIndex.get(c.id) ?? c.gridRow,
    })),
  );
}

/** 紐づけに従ってカラムを残し、accountId と id を差し替える。復元しないカラムは捨てる */
function remapColumns(
  columns: Column[],
  mapping: RestoreMapping,
  newId: () => string,
): Column[] {
  const result: Column[] = [];
  for (const column of columns) {
    const id = newId();
    if (isExternal(column)) {
      result.push({ ...column, id, accountId: id });
      continue;
    }
    const target = mapping[column.accountId];
    if (target == null) continue;
    result.push({ ...column, id, accountId: target });
  }
  return result;
}

/**
 * バックアップ内容と紐づけから、apply_restore に渡す復元内容を作る。
 * accountId（カラム・プリセット内カラム・defaultAccountId）を差し替え、
 * 全カラム（プリセット内を含む）の id を再採番し、グリッド配置を正規化する。
 * 入力は変更しない。
 */
export function buildRestorePayload(
  content: BackupContent,
  mapping: RestoreMapping,
  newId: () => string,
): RestorePayload {
  const columns = normalizeGridPositions(
    remapColumns(content.columns, mapping, newId),
  );

  const presets: ColumnPreset[] = [];
  for (const preset of content.globalSettings.presets) {
    const presetColumns = remapColumns(preset.columns, mapping, newId);
    if (presetColumns.length === 0) continue;
    presets.push({ ...preset, columns: normalizeGridPositions(presetColumns) });
  }

  const { defaultAccountId, ...rest } = content.globalSettings;
  const mappedDefault =
    defaultAccountId != null ? mapping[defaultAccountId] : undefined;
  const globalSettings: BackupGlobalSettings = { ...rest, presets };
  if (mappedDefault != null) {
    globalSettings.defaultAccountId = mappedDefault;
  }

  return { columns, globalSettings };
}

/** NG ワード（正規表現の構文）とリポスト非表示ユーザー ID を既存の基準で検証する。問題があればメッセージ */
export function validateBackupLists(
  content: BackupContent,
  t: AppTFunction,
): string | null {
  const settingsList = [
    {
      ngWords: content.globalSettings.ngWords,
      userIds: content.globalSettings.repostHiddenUserIds,
    },
    ...[
      ...content.columns,
      ...content.globalSettings.presets.flatMap((p) => p.columns),
    ].map((c) => ({
      ngWords: c.settings.ngWords,
      userIds: c.settings.repostHiddenUserIds ?? [],
    })),
  ];
  for (const { ngWords, userIds } of settingsList) {
    const ngError = validateNgWordLines(ngWords, t);
    if (ngError) return ngError;
    for (const id of userIds) {
      const idError = validateUserIdLine(id, t);
      if (idError) return idError;
    }
  }
  return null;
}

/** Rust の BackupError（tag = "kind"）に対応するエラー情報 */
const BACKUP_ERROR_KINDS = [
  "brokenJson",
  "formatMismatch",
  "futureVersion",
  "tooLarge",
  "limitExceeded",
  "invalidField",
  "io",
  "settingsUnreadable",
] as const;

type BackupErrorKind = (typeof BACKUP_ERROR_KINDS)[number];

export interface BackupErrorInfo {
  kind: BackupErrorKind;
  /** io の種別コード（selectionCancelled など）。OS 由来の失敗には無い */
  code?: string;
  /** 生のエラー文字列（OS 由来などの詳細） */
  message?: string;
  field?: string;
  reason?: string;
  found?: number | string | null;
  current?: number;
  limit?: number;
  size?: number;
}

const withDetail = (t: AppTFunction, base: string, detail?: string) =>
  detail ? t("messages:backup.error.withDetail", { base, detail }) : base;

/** 理由コードを翻訳する。未知のコード（読み込み時の生の解析エラー文字列など）はそのまま返す */
function describeReason(reason: string | undefined, t: AppTFunction) {
  // 理由コードは英数字のみ。それ以外（生の文字列）は辞書を引かない
  if (!reason || !/^[A-Za-z]+$/.test(reason)) return reason;
  // 動的キー（コードは Rust 側の理由コード。辞書との対応は backupRestore.error.test.ts が保証する）
  return t(`messages:backup.reason.${reason}` as never, {
    defaultValue: reason,
  });
}

/** io の種別コードを翻訳する。コードが無い／未知なら生のエラー文字列を使う */
function describeIoDetail(error: BackupErrorInfo, t: AppTFunction) {
  if (!error.code || !/^[A-Za-z]+$/.test(error.code)) return error.message;
  return t(`messages:backup.ioCode.${error.code}` as never, {
    detail: error.message ?? "",
    defaultValue: error.message,
  });
}

/** エラー種別から利用者向け文言を作る。将来バージョンだけ「アプリを更新してください」を案内する */
export function describeBackupError(
  error: BackupErrorInfo,
  t: AppTFunction,
): string {
  switch (error.kind) {
    case "futureVersion":
      return t("messages:backup.error.futureVersion");
    case "brokenJson":
      return t("messages:backup.error.brokenJson");
    case "formatMismatch":
      return t("messages:backup.error.formatMismatch");
    case "tooLarge":
      return t("messages:backup.error.tooLarge");
    case "limitExceeded":
      return withDetail(
        t,
        t("messages:backup.error.limitExceeded"),
        error.field,
      );
    case "invalidField":
      return withDetail(
        t,
        t("messages:backup.error.invalidField"),
        [error.field, describeReason(error.reason, t)]
          .filter(Boolean)
          .join(": "),
      );
    case "io":
      return withDetail(
        t,
        t("messages:backup.error.io"),
        describeIoDetail(error, t),
      );
    case "settingsUnreadable":
      return t("messages:backup.error.settingsUnreadable");
  }
}

/**
 * invoke が reject した値を BackupErrorInfo に変換する。
 * Rust の BackupError（tag = "kind"）はそのまま通し、それ以外（文字列や Error）は io として扱う。
 */
export function toBackupErrorInfo(error: unknown): BackupErrorInfo {
  if (
    typeof error === "object" &&
    error !== null &&
    "kind" in error &&
    typeof error.kind === "string" &&
    (BACKUP_ERROR_KINDS as readonly string[]).includes(error.kind)
  ) {
    return error as BackupErrorInfo;
  }
  return {
    kind: "io",
    message: error instanceof Error ? error.message : String(error),
  };
}
