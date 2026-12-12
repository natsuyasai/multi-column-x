/** Rust（`install_apk_update`）が「提供元不明アプリのインストール許可が無い」ときに返すエラーコード。 */
export const INSTALL_PERMISSION_REQUIRED_CODE = "install_permission_required";

/**
 * Android の更新で、端末の「不明なアプリのインストール」が未許可のため
 * インストールを開始できなかったことを表す。ユーザーに許可を促す表示に使う。
 */
export class InstallPermissionRequiredError extends Error {
  constructor() {
    super(INSTALL_PERMISSION_REQUIRED_CODE);
    this.name = "InstallPermissionRequiredError";
  }
}
