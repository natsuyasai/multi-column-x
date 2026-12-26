/**
 * 更新のインストーラを起動できずにアプリを起動し直したことの記録。
 * 起動し直すと画面の状態が消えるため、次の起動で失敗を知らせるために残す。
 * 記録を読み書きできなくても更新とは無関係に動くよう、失敗は無視する。
 */
const STORAGE_KEY = "mcx_installerLaunchFailed";

export function recordInstallerLaunchFailure(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {}
}

export function hasInstallerLaunchFailure(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearInstallerLaunchFailure(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}
