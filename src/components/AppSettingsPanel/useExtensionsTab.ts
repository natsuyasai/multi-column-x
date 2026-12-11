import { useCallback, useEffect, useState } from "react";
import type { ExtensionPageKind } from "@/services/extensions";
import type { DetectResult, ExtensionEntry } from "@/types";

export interface ExtensionsTabOperations {
  /** ポップアップ / オプションを開くアカウント。決まらなければ null */
  accountId: string | null;
  /** 追加・削除・有効無効の変更が成功したとき（全カラムの再読込に使う） */
  onExtensionsChanged: () => void;
  listExtensions: () => Promise<ExtensionEntry[]>;
  detectChromeExtensions: () => Promise<DetectResult>;
  /** フォルダ選択ダイアログ。キャンセルしたら null */
  pickFolder: () => Promise<string | null>;
  addFromFolder: (path: string) => Promise<unknown>;
  addChrome: (chromeId: string) => Promise<unknown>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  openPage: (
    id: string,
    kind: ExtensionPageKind,
    accountId: string,
  ) => Promise<void>;
}

export const DETECT_KEY = "detect";
export const PICK_KEY = "pick";

function markCandidateAdded(
  prev: DetectResult | null,
  chromeId: string,
): DetectResult | null {
  return prev
    ? {
        ...prev,
        items: prev.items.map((item) =>
          item.chromeId === chromeId ? { ...item, added: true } : item,
        ),
      }
    : prev;
}

/** 拡張機能タブの一覧・検出結果・処理中キー・失敗の状態と、各操作のハンドラを管理する */
export function useExtensionsTab({
  accountId,
  onExtensionsChanged,
  listExtensions,
  detectChromeExtensions,
  pickFolder,
  addFromFolder,
  addChrome,
  setEnabled,
  remove,
  openPage,
}: ExtensionsTabOperations) {
  const [entries, setEntries] = useState<ExtensionEntry[]>([]);
  const [detected, setDetected] = useState<DetectResult | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // 失敗の値そのものを持ち、描画時に表示言語で文言にする（言語切替に追従させる）
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);

  const refresh = useCallback(async () => {
    setEntries(await listExtensions());
  }, [listExtensions]);

  useEffect(() => {
    let cancelled = false;
    listExtensions().then(
      (items) => {
        if (!cancelled) setEntries(items);
      },
      (e: unknown) => {
        if (!cancelled) setFailure({ error: e });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [listExtensions]);

  const busy = busyKey !== null;

  /** 処理中表示とエラー表示を共通化する。変更系は成功時のみ再読込を通知する */
  const run = async (
    key: string,
    action: () => Promise<void>,
    changed: boolean,
  ) => {
    if (busy) return;
    setBusyKey(key);
    setFailure(null);
    try {
      await action();
      if (changed) {
        onExtensionsChanged();
        await refresh();
      }
    } catch (e) {
      setFailure({ error: e });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddFromFolder = () =>
    run(
      PICK_KEY,
      async () => {
        const path = await pickFolder();
        if (path === null) return;
        await addFromFolder(path);
        onExtensionsChanged();
        await refresh();
      },
      false,
    );

  const handleDetect = () =>
    run(
      DETECT_KEY,
      async () => {
        setDetected(await detectChromeExtensions());
      },
      false,
    );

  const handleAddChrome = (chromeId: string) =>
    run(
      `chrome:${chromeId}`,
      async () => {
        await addChrome(chromeId);
        setDetected((prev) => markCandidateAdded(prev, chromeId));
      },
      true,
    );

  const handleToggle = (entry: ExtensionEntry, enabled: boolean) =>
    run(`toggle:${entry.id}`, () => setEnabled(entry.id, enabled), true);

  const handleRemove = (entry: ExtensionEntry) =>
    run(`remove:${entry.id}`, () => remove(entry.id), true);

  // ポップアップ / オプションの表示は拡張機能の設定を変えないため、再読込は通知しない
  const handleOpen = (entry: ExtensionEntry, kind: ExtensionPageKind) =>
    run(
      `open:${kind}:${entry.id}`,
      async () => {
        if (accountId === null) return;
        await openPage(entry.id, kind, accountId);
      },
      false,
    );

  return {
    entries,
    detected,
    busyKey,
    busy,
    failure,
    handleAddFromFolder,
    handleDetect,
    handleAddChrome,
    handleToggle,
    handleRemove,
    handleOpen,
  };
}
