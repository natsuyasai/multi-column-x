// App の起動時初期化（表示倍率・プラットフォーム属性・設定ロード・カラム復元・更新確認など）をまとめたフック。
// フック（effect）の呼び出し順は App から切り出す前と同じに保つこと（effect は宣言順に実行される）。
import { platform } from "@tauri-apps/plugin-os";
import { useCallback, useEffect, useMemo } from "react";
import type {
  AccountsController,
  AppStoreState,
  ColumnsController,
} from "@/hooks/appControllerTypes";
import { useAppBootstrap } from "@/hooks/useAppBootstrap";
import { useAppUpdater } from "@/hooks/useAppUpdater";
import { useH264Setup } from "@/hooks/useH264Setup";
import { useNativeWayland } from "@/hooks/useNativeWayland";
import { usePendingDataDirectoryCleanup } from "@/hooks/usePendingDataDirectoryCleanup";
import { usePlatformAttribute } from "@/hooks/usePlatformAttribute";
import { useStartupValue } from "@/hooks/useStartupValue";
import { useUiScale } from "@/hooks/useUiScale";
import { useWhatsNew } from "@/hooks/useWhatsNew";
import { installAndroidBackBridge } from "@/lib/androidBackHandler";
import { getTopBarHeight } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { openReleasePage } from "@/services/releasePage";

interface UseAppStartupArgs {
  store: AppStoreState;
  columnsApi: ColumnsController;
  accountsApi: AccountsController;
  topBarHeight: number;
}

/** Linux デスクトップか（設定画面の Linux 向けセクションの表示条件） */
function useIsLinuxDesktop(isMobile: boolean): boolean {
  return useMemo(() => {
    try {
      return !isMobile && platform() === "linux";
    } catch {
      return false;
    }
  }, [isMobile]);
}

export function useAppStartup({
  store,
  columnsApi,
  accountsApi,
  topBarHeight,
}: UseAppStartupArgs) {
  const { globalSettings, isMobile, isLoaded, topBarExpanded } = store;
  // 起動時初期化（プラットフォーム検出→設定ロード→バージョン取得→カラム復元→
  // 表示サイズ適用）をまとめたフック。
  // アプリUI倍率（<html> の font-size と rootFontPx）を適用する。effect は宣言順に実行されるため、
  // useAppBootstrap の復元 effect より前に置き、復元時点で rootFontPx が確定済みであるようにする。
  // isMobile は初回 effect で確定済みの state を受け取り、変わったら再評価される。
  const uiScaleFactor = useUiScale(globalSettings.uiScale ?? "auto", isMobile);
  // CSS のプラットフォーム別スタイル用に <html> へ data-platform を付与する。
  usePlatformAttribute(isMobile);
  // Android の戻る操作をネイティブ（MainActivity）から問い合わせられるよう入口を公開する。
  useEffect(() => {
    if (isMobile) installAndroidBackBridge();
  }, [isMobile]);

  const { columnsRestored, visibleColumnsReady, appVersion } = useAppBootstrap({
    setIsMobile: store.setIsMobile,
    setProfileApiSupported: store.setProfileApiSupported,
    loadSettings: store.loadSettings,
    isLoaded,
    // topBarHeight は描画時に計算されるため、倍率適用前の値になり得る。復元時に取り直す。
    restoreColumns: (_topBarHeight, onShownColumnsReady) =>
      columnsApi.restoreColumns(
        getTopBarHeight(topBarExpanded),
        onShownColumnsReady,
      ),
    topBarHeight,
    columns: columnsApi.columns,
    columnScale: globalSettings.columnScale,
  });
  // 起動時（カラム復元後）に、削除できずに残っているデータフォルダを削除する
  usePendingDataDirectoryCleanup(
    columnsRestored,
    accountsApi.retryPendingDataDirectoryDeletions,
  );
  // 起動時のダイアログ（更新通知・更新内容・H.264 案内）は、設定を読み込んだら（= カラム復元の
  // 開始と同時に）確認を始め、全カラムの作成完了を待たない。カラムは 1 秒間隔で 1 件ずつ作るため、
  // 完了を待つとカラム数に比例して表示が遅れる。復元の途中でダイアログが開いても、カラムの作成側が
  // ダイアログ表示中は画面外に作る（作成中に開いた場合は作成後に退避し直す）ため、裏に隠れない。
  const startupDialogsReady = isLoaded;
  const updater = useAppUpdater(isMobile, startupDialogsReady);
  const whatsNew = useWhatsNew(startupDialogsReady);
  const handleOpenReleasePage = useCallback(() => {
    openReleasePage().catch(logError("App:openReleasePage"));
  }, []);
  const h264Setup = useH264Setup(startupDialogsReady);
  const isLinux = useIsLinuxDesktop(isMobile);
  // 起動時に読み込んだハードウェアデコード設定。設定変更後も再起動までは「再起動後に反映」を出すため保持する
  const startupHardwareVideoDecodeEnabled = useStartupValue(
    isLoaded,
    globalSettings.hardwareVideoDecodeEnabled,
  );
  const nativeWayland = useNativeWayland({
    isLinux,
    isLoaded,
    enabled: globalSettings.linuxNativeWaylandEnabled,
  });

  return {
    uiScaleFactor,
    columnsRestored,
    visibleColumnsReady,
    appVersion,
    updater,
    whatsNew,
    handleOpenReleasePage,
    h264Setup,
    isLinux,
    startupHardwareVideoDecodeEnabled,
    nativeWayland,
  };
}

export type AppStartup = ReturnType<typeof useAppStartup>;
