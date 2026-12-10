// src/lib/joinClassNames.ts
/** 偽値（false / undefined）を除いて、クラス名を半角スペースで連結する */
export function joinClassNames(
  ...names: (string | false | undefined)[]
): string {
  return names.filter(Boolean).join(" ");
}
