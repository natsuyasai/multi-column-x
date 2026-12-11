// App が組み立てるフックの戻り値の型。App から切り出したフック・部品の引数に使う
import type { useAccounts } from "@/hooks/useAccounts";
import type { useColumns } from "@/hooks/useColumns";
import type { useAppStore } from "@/store/useAppStore";

/** useAppStore()（セレクタなし）の戻り値 */
export type AppStoreState = ReturnType<typeof useAppStore.getState>;
/** useColumns() の戻り値 */
export type ColumnsController = ReturnType<typeof useColumns>;
/** useAccounts() の戻り値 */
export type AccountsController = ReturnType<typeof useAccounts>;
