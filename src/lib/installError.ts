/**
 * Rust（`install_apk_update`）が Android の更新に失敗したときに返すエラーコード。
 * Kotlin の `ApkInstaller.RESULT_*` と Rust の `install_result_to_result` に対応する。値は同期すること。
 */
const INSTALL_ERROR_CODES = [
  // 端末の「不明なアプリのインストール」が未許可で、更新を開始できなかった
  "install_permission_required",
  // APK のダウンロードに失敗した（通信エラー・HTTP エラー・保存失敗）
  "download_failed",
  // ダウンロードした APK のハッシュが期待値と一致せず、インストールを中止した
  "hash_mismatch",
  // OS のインストーラを起動できなかった
  "installer_launch_failed",
] as const;

export type InstallErrorCode = (typeof INSTALL_ERROR_CODES)[number];

/** Rust から返ったエラー値がインストール失敗のコードか判定する。 */
export function isInstallErrorCode(value: unknown): value is InstallErrorCode {
  return (
    typeof value === "string" &&
    (INSTALL_ERROR_CODES as readonly string[]).includes(value)
  );
}

/**
 * Android の更新のインストールが、原因の分かる形で失敗したことを表す。
 * 更新ダイアログが原因に応じた案内を出し、再試行できる状態へ戻すために使う。
 */
export class InstallError extends Error {
  readonly code: InstallErrorCode;

  constructor(code: InstallErrorCode) {
    super(code);
    this.name = "InstallError";
    this.code = code;
  }
}
