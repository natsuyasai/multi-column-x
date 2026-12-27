// useAccounts の外にあるフックから、その accountNotice（確認ダイアログ）へ失敗を表示するための受け渡し。
// 表示の仕組みは accountNotice のままで、状態を持つ useAccounts が受け取り口を登録する。
import { useEffect } from "react";
import type { AccountNotice } from "./useAccounts";

type NoticeReceiver = (notice: AccountNotice) => void;

let receiver: NoticeReceiver | null = null;

export function showAccountNotice(notice: AccountNotice): void {
  receiver?.(notice);
}

export function useAccountNoticeReceiver(receive: NoticeReceiver): void {
  useEffect(() => {
    receiver = receive;
    return () => {
      if (receiver === receive) receiver = null;
    };
  }, [receive]);
}
