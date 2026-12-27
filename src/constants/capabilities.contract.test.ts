// X 上のページ（remote webview）に付与する capability のドリフト検出。
// column-webview.json は x.com / twitter.com のリモートページから読み込まれる。イベントは送信だけでなく
// 購読も許可しない（宛先を絞ったイベントも読め、ウィンドウを閉じる操作も止められるため）。
import { describe, it, expect } from "vitest";
import columnWebviewCapability from "../../src-tauri/capabilities/column-webview.json";

describe("column-webview capabilityの契約", () => {
  it("X上のページ向けの権限はアプリのコマンドだけで、イベントの購読も送信も含まれない", () => {
    const { permissions } = columnWebviewCapability;

    expect(permissions.length).toBeGreaterThan(0);
    expect(permissions.filter((p) => !p.startsWith("allow-"))).toEqual([]);
  });
});
