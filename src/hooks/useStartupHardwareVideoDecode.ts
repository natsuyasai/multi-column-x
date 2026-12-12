import { useEffect, useState } from "react";

/**
 * 起動時に読み込んだハードウェアデコード設定。
 * 設定変更後も再起動までは「再起動後に反映」を出すため保持する（読み込み前は null）。
 */
export function useStartupHardwareVideoDecode(
  isLoaded: boolean,
  hardwareVideoDecodeEnabled: boolean,
): boolean | null {
  const [
    startupHardwareVideoDecodeEnabled,
    setStartupHardwareVideoDecodeEnabled,
  ] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isLoaded) return;
    setStartupHardwareVideoDecodeEnabled(
      (prev) => prev ?? hardwareVideoDecodeEnabled,
    );
  }, [isLoaded, hardwareVideoDecodeEnabled]);
  return startupHardwareVideoDecodeEnabled;
}
