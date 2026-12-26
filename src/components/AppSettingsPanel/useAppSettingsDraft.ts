import { useCallback, useMemo, useState } from "react";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import type { AppTFunction } from "@/i18n/types";
import { validateDraftLists } from "@/lib/lineListValidation";
import { nextDraftOnSmallImageChange } from "@/lib/scrollRestoreSetting";
import type { GlobalSettings } from "@/types";
import {
  VALIDATION_ERROR_CATEGORY,
  dirtyCategories,
} from "./settingsCategories";
import {
  createSettingsDraft,
  toGlobalSettingsPatch,
  type SettingsDraft,
} from "./settingsDraft";

interface UseAppSettingsDraftOptions {
  settings: GlobalSettings;
  onApply: (patch: Partial<GlobalSettings>) => void;
  onClose: () => void;
  t: AppTFunction;
  /** 入力エラーで適用できなかったとき（エラーのあるカテゴリへ切り替える） */
  onValidationError: () => void;
  layout: LayoutApply;
}

/** 別の下書きを持つカラム配置の、共有下書きと一緒に適用するための情報 */
interface LayoutApply {
  dirty: boolean;
  /** true の間は何も適用しない（未割当のカラムがある） */
  blocked: boolean;
  apply: () => void;
}

/**
 * アプリ設定の共有下書き・未適用の変更の確認・入力エラー・適用処理をまとめる。
 */
export function useAppSettingsDraft({
  settings,
  onApply,
  onClose,
  t,
  onValidationError,
  layout,
}: UseAppSettingsDraftOptions) {
  const [initialDraft, setInitialDraft] = useState<SettingsDraft>(() =>
    createSettingsDraft(settings),
  );
  const [draft, setDraft] = useState<SettingsDraft>(initialDraft);
  // ピンは設定画面の外（投稿ウィンドウ）からも切り替わる。古い下書きの適用で巻き戻さないよう、
  // このキーだけを追従させる。effect だと追従前の値で 1 回描画されるため描画中に調整する
  const [seenComposeKeepOpen, setSeenComposeKeepOpen] = useState(
    settings.composeKeepOpen,
  );
  if (seenComposeKeepOpen !== settings.composeKeepOpen) {
    const { composeKeepOpen } = settings;
    setSeenComposeKeepOpen(composeKeepOpen);
    setInitialDraft((prev) => ({ ...prev, composeKeepOpen }));
    setDraft((prev) => ({ ...prev, composeKeepOpen }));
  }
  const dirty = useMemo(
    () => dirtyCategories(initialDraft, draft),
    [initialDraft, draft],
  );
  const guard = useUnsavedChangesGuard(dirty.size > 0 || layout.dirty, onClose);
  // 確認メッセージ自身が Esc を処理するため、表示中はパネル側の Esc を無効にする
  const noop = useCallback(() => {}, []);
  const [ngWordsError, setNgWordsError] = useState<string | null>(null);
  const [repostHiddenUserIdsError, setRepostHiddenUserIdsError] = useState<
    string | null
  >(null);

  const set = <K extends keyof SettingsDraft>(
    key: K,
    value: SettingsDraft[K],
  ) => {
    setDraft((prev) =>
      key === "smallImageEnabled"
        ? nextDraftOnSmallImageChange(prev, value as boolean)
        : { ...prev, [key]: value },
    );
  };

  const hasValidationError =
    ngWordsError !== null || repostHiddenUserIdsError !== null;
  const errorCategory = hasValidationError ? VALIDATION_ERROR_CATEGORY : null;

  const handleApply = () => {
    // ボタンは押せないが、入力欄の Enter からも呼ばれる
    if (layout.blocked) return;
    const validation = validateDraftLists(
      draft.globalNgWordsText,
      draft.globalRepostHiddenUserIdsText,
      t,
    );
    if (validation.kind === "invalid") {
      if (validation.field === "ngWords") {
        setNgWordsError(validation.error);
      } else {
        setNgWordsError(null);
        setRepostHiddenUserIdsError(validation.error);
      }
      onValidationError();
      return;
    }
    setNgWordsError(null);
    setRepostHiddenUserIdsError(null);
    // 全体設定の適用は WebView の作り直しを判定するので、配置を先に反映する
    if (layout.dirty) layout.apply();
    if (!layout.dirty || dirty.size > 0) {
      onApply(
        toGlobalSettingsPatch(draft, {
          ngWords: validation.ngWords,
          repostHiddenUserIds: validation.repostHiddenUserIds,
        }),
      );
    }
    onClose();
  };

  return {
    draft,
    set,
    dirty,
    guard,
    noop,
    ngWordsError,
    repostHiddenUserIdsError,
    hasValidationError,
    errorCategory,
    handleApply,
  };
}
