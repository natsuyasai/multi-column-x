// src/hooks/desktopColumnRestore.ts
// デスクトップの起動時・一斉読み込みのカラム作成（1 秒間隔で 1 件ずつ）
import { platform } from "@tauri-apps/plugin-os";
import { BULK_LOAD_GAP_MS } from "@/lib/autoReloadScheduler";
import { getHeaderHeight, type ColumnBounds } from "@/lib/gridLayout";
import { logError } from "@/lib/log";
import { runSeriallyWithInterval } from "@/lib/serialRunner";
import {
  createColumnWebview,
  resizeColumnWebview,
} from "@/services/columnWebview";
import { resolveColumnDataDirectory } from "@/services/externalColumn";
import { useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import { isColumnRebuildSuperseded } from "./columnRebuildQueue";
import { desktopOffscreenBounds } from "./columnWebviewPlacement";

interface DesktopSerialCreateArgs {
  columns: Column[];
  accounts: Account[];
  bounds: Record<string, ColumnBounds>;
  topBarHeight: number;
  containerHeight: number;
  /** ダイアログ表示中か（作成のたびに読む） */
  isDialogOpen: () => boolean;
  /** 全カラムの再配置（作成済みのカラムだけが対象になる） */
  recalculate: () => Promise<void>;
  /** 復元中に作成済みのカラム ID を持つ（再配置が未作成のカラムへ送られないようにする） */
  restoringRef: { current: Set<string> | null };
}

/**
 * カラムを 1 秒間隔で 1 件ずつ作成する（Bot 判定を招く一斉読み込みを避ける）。
 *
 * - Linux ではカラムを非表示で作成する。作成し終えたカラムは、次のカラムを作る直前
 *   （前のカラムを作ってから約 1 秒後）に、WM がウィンドウ位置を確定した後の座標で
 *   配置・表示する。作成直後に出さないのは、位置の確定前に可視化すると WebProcess が
 *   不正な状態で起動するため。
 * - ダイアログ表示中は画面外の座標で作成し、途中の配置も行わない（作成済みのカラムが
 *   ダイアログの前面に残らないようにする）。
 * - 途中で次の作り直しが要求されたら、残りを作らずに終える。
 * - 終了時（例外でも）に復元中の状態を解除する。
 */
export async function createDesktopColumnsSerially({
  columns,
  accounts,
  bounds,
  topBarHeight,
  containerHeight,
  isDialogOpen,
  recalculate,
  restoringRef,
}: DesktopSerialCreateArgs): Promise<void> {
  const created = new Set<string>();
  restoringRef.current = created;
  try {
    await runSeriallyWithInterval(
      columns,
      async ({ id }) => {
        if (isColumnRebuildSuperseded()) return false;
        const b = bounds[id];
        // 順番が来るまでに設定が変わりうるため、この時点の定義で作る。
        // 削除されたカラムは作らない（待たずに次へ）
        const column = useAppStore.getState().columns.find((c) => c.id === id);
        if (!b || !column) return false;
        const dataDirectory = await resolveColumnDataDirectory(
          column,
          accounts,
        );
        if (dataDirectory === undefined) return false;
        if (created.size > 0 && platform() === "linux" && !isDialogOpen()) {
          await recalculate();
        }
        const offscreen = desktopOffscreenBounds(
          column,
          topBarHeight + getHeaderHeight(),
          b.height,
          containerHeight,
        );
        const createBounds = isDialogOpen() ? offscreen : b;
        try {
          await createColumnWebview(column, dataDirectory, createBounds);
          created.add(column.id);
          // 作成中にダイアログが開いた場合、ダイアログ側の退避は作成前（存在しない WebView）に
          // 当たって空振りしている。通常座標で作ったこのカラムをここで退避し直す。
          if (isDialogOpen()) {
            if (createBounds === offscreen) return;
            await resizeColumnWebview(column.id, offscreen).catch(
              logError("restoreDesktopColumns:evacuateCreatedColumn"),
            );
            return;
          }
          // 画面外で作っている間にダイアログが閉じた場合、閉じたときの再配置はこのカラムを
          // 対象にできていない。Linux は作成直後に出せないので、次の作成の直前の配置に任せる。
          if (createBounds === offscreen && platform() !== "linux") {
            await recalculate();
          }
        } catch (e) {
          logError("restoreDesktopColumns:createColumnWebview")(e);
        }
      },
      BULK_LOAD_GAP_MS,
    );
  } finally {
    restoringRef.current = null;
  }
}
