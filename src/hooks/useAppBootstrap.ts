// src/hooks/useAppBootstrap.ts
// アプリ起動時の初期化処理（プラットフォーム検出→設定ロード→バージョン取得→
// カラム復元→表示サイズ適用）をまとめたフック。effect の宣言順が意味を持つため、
// 呼び出し側（App.tsx）でも同じ位置で呼び出すこと。
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";
import { useEffect, useRef, useState } from "react";
import { IPC_COMMANDS } from "@/constants/ipc";
import { logError } from "@/lib/log";
import { startColumnScaleSync } from "@/services/columnScaleSync";
import type { Column, ColumnScale } from "@/types";

interface UseAppBootstrapArgs {
  setIsMobile: (mobile: boolean) => void;
  setProfileApiSupported: (supported: boolean) => void;
  loadSettings: () => void;
  isLoaded: boolean;
  /**
   * 起動時のカラム復元。onShownColumnsReady は、画面に表示されるカラムを作り終えた時点
   * （Android。残りのカラムの作成を待たない）で呼ぶ。
   */
  restoreColumns: (
    topBarHeight: number,
    onShownColumnsReady: () => void,
  ) => Promise<void>;
  topBarHeight: number;
  columns: Column[];
  columnScale: ColumnScale | undefined;
}

/**
 * x.com の表示サイズ（localforage の device:rweb.settings）を各カラムへ適用する。
 * 変更時は今あるカラムへ、以降に作られるカラムへは作成のたびに送る。
 */
function useColumnScale(
  columns: Column[],
  scale: ColumnScale,
  isLoaded: boolean,
): void {
  // 作られたカラムへ送る値。標準のまま変えていなければ null にして送らない
  // （x.com 側で利用者が選んだサイズを上書きしないため）。
  const scaleForNewColumnsRef = useRef<ColumnScale | null>(null);

  const syncRef = useRef<ReturnType<typeof startColumnScaleSync> | null>(null);

  useEffect(() => {
    const sync = startColumnScaleSync(() => scaleForNewColumnsRef.current);
    syncRef.current = sync;
    return sync.stop;
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    if (scale !== "default" || scaleForNewColumnsRef.current !== null) {
      scaleForNewColumnsRef.current = scale;
    }
    columns.forEach((column) => syncRef.current?.apply(column.id, scale));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scale / isLoaded 変化時のみ適用し、columns 変化では再適用しない
  }, [scale, isLoaded]);
}

interface UseAppBootstrapResult {
  columnsRestored: boolean;
  /** 画面に表示されるカラムの作成が終わったか（Android のスワイプバー・タブ切り替えのゲート） */
  visibleColumnsReady: boolean;
  appVersion: string;
}

export function useAppBootstrap({
  setIsMobile,
  setProfileApiSupported,
  loadSettings,
  isLoaded,
  restoreColumns,
  topBarHeight,
  columns,
  columnScale,
}: UseAppBootstrapArgs): UseAppBootstrapResult {
  // カラム（ネイティブ WebView）の復元が完了したかどうか（残っているデータフォルダの削除のゲート）。
  const [columnsRestored, setColumnsRestored] = useState(false);
  // 画面に表示されるカラムの作成が終わったかどうか。Android は残りのカラムを 1 秒間隔で
  // 順に作るため、全カラムの復元（columnsRestored）より先に立つ。スワイプバーの同期だけが
  // こちらを使う。更新確認・更新内容の表示などはどちらも待たない（useAppStartup を参照）。
  const [visibleColumnsReady, setVisibleColumnsReady] = useState(false);
  const [appVersion, setAppVersion] = useState("");

  // プラットフォーム検出は loadSettings より先に完了させる必要がある。
  // restoreColumns（isLoaded 後に呼ばれる）が isMobile を読むため、
  // setIsMobile は同期的に完了しなければならない。effect の順序を変えないこと。
  useEffect(() => {
    try {
      const mobile = platform() === "android";
      setIsMobile(mobile);
      if (mobile) {
        invoke<boolean>(IPC_COMMANDS.IS_WEBVIEW_PROFILE_SUPPORTED)
          .then(setProfileApiSupported)
          .catch(logError("is_webview_profile_supported"));
      }
    } catch (e) {
      logError("platform()")(e);
    }
  }, [setIsMobile, setProfileApiSupported]);

  // マウント時のみ設定をロードする（loadSettings 変化で再実行させない）
  useEffect(() => {
    loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- マウント時のみ設定をロードする
  }, []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(logError("getVersion"));
  }, []);

  // isLoaded が true になった（= DOM レンダリング完了後）タイミングで WebView を復元
  // isLoaded の true 遷移時のみ実行し、topBarHeight 変化で再復元させない
  useEffect(() => {
    if (isLoaded) {
      // 復元が一巡したら（成功・失敗どちらでも）フラグを立てる
      restoreColumns(topBarHeight, () => setVisibleColumnsReady(true))
        .catch(logError("useAppBootstrap:restoreColumns"))
        .finally(() => {
          setVisibleColumnsReady(true);
          setColumnsRestored(true);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isLoaded の true 遷移時のみ復元し、topBarHeight 変化で再復元させない
  }, [isLoaded]);

  useColumnScale(columns, columnScale ?? "default", isLoaded);

  return { columnsRestored, visibleColumnsReady, appVersion };
}
