import { useState } from "react";
import { useAndroidBackHandler } from "@/hooks/useAndroidBackHandler";
import {
  INITIAL_CATEGORY,
  VALIDATION_ERROR_CATEGORY,
  type SettingsCategoryId,
} from "./settingsCategories";

/**
 * アプリ設定のカテゴリ切替（デスクトップのサイドナビ / Android の一覧→詳細）の状態。
 * Android では端末の戻る操作で詳細画面からカテゴリ一覧へ戻す。
 */
export function useSettingsCategoryNavigation(isMobile: boolean) {
  const [activeCategory, setActiveCategory] =
    useState<SettingsCategoryId>(INITIAL_CATEGORY);
  /** Android の詳細表示中のカテゴリ。null ならカテゴリ一覧 */
  const [mobileDetail, setMobileDetail] = useState<SettingsCategoryId | null>(
    null,
  );
  // Android の戻る操作: 詳細画面ならカテゴリ一覧に戻す（一覧ではネイティブ側の既定動作に委ねる）
  useAndroidBackHandler(isMobile && mobileDetail !== null, () => {
    setMobileDetail(null);
    return true;
  });

  /** 入力エラーがあるときはエラーのあるカテゴリへ切り替える */
  const showValidationErrorCategory = () => {
    setActiveCategory(VALIDATION_ERROR_CATEGORY);
    if (isMobile) setMobileDetail(VALIDATION_ERROR_CATEGORY);
  };

  return {
    activeCategory,
    setActiveCategory,
    mobileDetail,
    setMobileDetail,
    showValidationErrorCategory,
  };
}
