import { useEffect, useState } from "react";

/**
 * 起動時に読み込んだ設定値。
 * 起動時にだけ読まれる設定は、変更後も再起動までは「再起動後に反映」を出すため保持する（読み込み前は null）。
 */
export function useStartupValue(
  isLoaded: boolean,
  value: boolean,
): boolean | null {
  const [startupValue, setStartupValue] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isLoaded) return;
    setStartupValue((prev) => prev ?? value);
  }, [isLoaded, value]);
  return startupValue;
}
