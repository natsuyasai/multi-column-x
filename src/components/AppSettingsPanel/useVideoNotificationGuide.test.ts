import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { useVideoNotificationGuide } from "./useVideoNotificationGuide";

const service = vi.hoisted(() => ({
  canShow: vi.fn<() => Promise<boolean>>(),
  open: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/services/videoNotifications", () => ({
  canShowVideoNotifications: service.canShow,
  openNotificationSettings: service.open,
}));

const setMinimized = (minimized: boolean) =>
  act(() => {
    useAutoReloadStore.getState().setActivity({ appActive: true, minimized });
  });

beforeEach(() => {
  service.canShow.mockReset();
  service.open.mockReset();
  service.open.mockResolvedValue(undefined);
  useAutoReloadStore
    .getState()
    .setActivity({ appActive: true, minimized: false });
});

afterEach(() => {
  useAutoReloadStore
    .getState()
    .setActivity({ appActive: true, minimized: false });
});

describe("useVideoNotificationGuide", () => {
  it("通知を表示できないと確認できたときは案内を出す", async () => {
    service.canShow.mockResolvedValue(false);
    const { result } = renderHook(() => useVideoNotificationGuide(true));

    await waitFor(() => expect(result.current.blocked).toBe(true));
    expect(result.current.openFailed).toBe(false);
  });

  it("通知を表示できるときは案内を出さない", async () => {
    service.canShow.mockResolvedValue(true);
    const { result } = renderHook(() => useVideoNotificationGuide(true));

    await waitFor(() => expect(service.canShow).toHaveBeenCalledTimes(1));
    expect(result.current.blocked).toBe(false);
  });

  it("通知の状態を確認できないときは案内を出さない", async () => {
    service.canShow.mockRejectedValue(new Error("android context"));
    const { result } = renderHook(() => useVideoNotificationGuide(true));

    await waitFor(() => expect(service.canShow).toHaveBeenCalledTimes(1));
    expect(result.current.blocked).toBe(false);
  });

  it("無効のとき（デスクトップ）は通知の状態を問い合わせない", async () => {
    service.canShow.mockResolvedValue(false);
    const { result } = renderHook(() => useVideoNotificationGuide(false));

    await act(async () => {});
    expect(service.canShow).not.toHaveBeenCalled();
    expect(result.current.blocked).toBe(false);
  });

  it("通知をオンにしてアプリに戻ると案内が消える", async () => {
    service.canShow.mockResolvedValue(false);
    const { result } = renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(result.current.blocked).toBe(true));

    // 端末の設定を開いてアプリが背面に回り、通知をオンにして前面に戻る
    setMinimized(true);
    service.canShow.mockResolvedValue(true);
    setMinimized(false);

    await waitFor(() => expect(result.current.blocked).toBe(false));
    expect(service.canShow).toHaveBeenCalledTimes(2);
  });

  it("背面にいる間は問い合わせない", async () => {
    service.canShow.mockResolvedValue(false);
    renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(service.canShow).toHaveBeenCalledTimes(1));

    setMinimized(true);

    await act(async () => {});
    expect(service.canShow).toHaveBeenCalledTimes(1);
  });

  it("通知をオンにして戻ると設定を開けなかった表示も消える", async () => {
    service.canShow.mockResolvedValue(false);
    service.open.mockRejectedValue(new Error("no activity"));
    const { result } = renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(result.current.blocked).toBe(true));
    act(() => result.current.openSettings());
    await waitFor(() => expect(result.current.openFailed).toBe(true));

    setMinimized(true);
    service.canShow.mockResolvedValue(true);
    setMinimized(false);

    await waitFor(() => expect(result.current.blocked).toBe(false));
    expect(result.current.openFailed).toBe(false);
  });

  it("設定画面を開けないときは開けなかったことを示す", async () => {
    service.canShow.mockResolvedValue(false);
    service.open.mockRejectedValue(new Error("no activity"));
    const { result } = renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(result.current.blocked).toBe(true));

    act(() => result.current.openSettings());

    await waitFor(() => expect(result.current.openFailed).toBe(true));
    expect(service.open).toHaveBeenCalledTimes(1);
  });

  it("設定画面を開けたときは開けなかった表示を出さない", async () => {
    service.canShow.mockResolvedValue(false);
    const { result } = renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(result.current.blocked).toBe(true));

    act(() => result.current.openSettings());

    await act(async () => {});
    expect(service.open).toHaveBeenCalledTimes(1);
    expect(result.current.openFailed).toBe(false);
  });

  it("古い問い合わせの結果が後から届いても新しい結果を上書きしない", async () => {
    let resolveFirst: (value: boolean) => void = () => {};
    service.canShow.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (resolveFirst = resolve)),
    );
    service.canShow.mockResolvedValue(true);
    const { result } = renderHook(() => useVideoNotificationGuide(true));
    await waitFor(() => expect(service.canShow).toHaveBeenCalledTimes(1));

    // 1 回目の結果を待つ間に背面→前面で再確認し、新しい結果（オン）が先に届く
    setMinimized(true);
    setMinimized(false);
    await waitFor(() => expect(service.canShow).toHaveBeenCalledTimes(2));
    await act(async () => {});
    await act(async () => resolveFirst(false));

    expect(result.current.blocked).toBe(false);
  });

  it("アンマウント後に設定画面を開けなかった結果が届いても状態を更新しない", async () => {
    service.canShow.mockResolvedValue(false);
    let rejectOpen: (reason: Error) => void = () => {};
    service.open.mockImplementation(
      () => new Promise<void>((_, reject) => (rejectOpen = reject)),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, unmount } = renderHook(() =>
      useVideoNotificationGuide(true),
    );
    await waitFor(() => expect(result.current.blocked).toBe(true));
    act(() => result.current.openSettings());

    unmount();
    await act(async () => rejectOpen(new Error("late")));

    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
