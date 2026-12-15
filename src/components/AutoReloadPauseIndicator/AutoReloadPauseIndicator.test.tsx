import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoReloadStore } from "@/store/useAutoReloadStore";
import { expectAccessibleControls } from "@/test-utils/a11y";
import type { Account } from "@/types";
import { AutoReloadPauseIndicator } from "./AutoReloadPauseIndicator";

const accounts: Account[] = [
  {
    id: "acc-1",
    label: "アカウントA",
    dataDirectory: "/data/a",
    color: "#1d9bf0",
    createdAt: "2026-05-02T00:00:00Z",
  },
  {
    id: "acc-2",
    label: "アカウントB",
    dataDirectory: "/data/b",
    color: "#e0245e",
    createdAt: "2026-05-02T00:00:00Z",
  },
];

beforeEach(() => {
  useAutoReloadStore.setState(useAutoReloadStore.getInitialState());
});

describe("AutoReloadPauseIndicator", () => {
  it("自動停止しているアカウントが無いときは何も表示しない", () => {
    const { container } = render(
      <AutoReloadPauseIndicator accounts={accounts} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("自動停止しているアカウントがあるとツールバーに停止中の表示が出る", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 900_000, reason: "denied" } },
      );
    render(<AutoReloadPauseIndicator accounts={accounts} />);
    expect(
      screen.getByRole("button", { name: "自動更新の停止中の内容" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("停止中の表示を押すと停止しているアカウント・理由・再開予定時刻が分かる", () => {
    const until = new Date(2026, 11, 13, 21, 5).getTime();
    useAutoReloadStore
      .getState()
      .setSnapshot({}, { "acc-1": { until, reason: "denied" } });
    render(<AutoReloadPauseIndicator accounts={accounts} />);

    fireEvent.click(
      screen.getByRole("button", { name: "自動更新の停止中の内容" }),
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("アカウントA");
    expect(dialog).toHaveTextContent("通信の拒否");
    expect(dialog).toHaveTextContent("21:05 に再開予定");
    // ネイティブの <dialog>（ModalDialog）は使わない
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("自動停止が終わるとツールバーの停止中の表示が消える", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    const { container } = render(
      <AutoReloadPauseIndicator accounts={accounts} />,
    );
    expect(screen.getByRole("button")).toBeInTheDocument();

    act(() => useAutoReloadStore.getState().setSnapshot({}, {}));

    expect(container).toBeEmptyDOMElement();
  });

  it("開いている間に自動停止が終わるとポップオーバーが閉じてカラム退避の解除が通知される", () => {
    const onOpenChange = vi.fn();
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    render(
      <AutoReloadPauseIndicator
        accounts={accounts}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    act(() => useAutoReloadStore.getState().setSnapshot({}, {}));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("開いたまま取り外されたときもカラム退避の解除が通知される", () => {
    const onOpenChange = vi.fn();
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    const { unmount } = render(
      <AutoReloadPauseIndicator
        accounts={accounts}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    unmount();

    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("自動停止が始まってもポップオーバーは自動では開かず退避も通知されない", () => {
    const onOpenChange = vi.fn();
    render(
      <AutoReloadPauseIndicator
        accounts={accounts}
        onOpenChange={onOpenChange}
      />,
    );

    act(() =>
      useAutoReloadStore
        .getState()
        .setSnapshot(
          {},
          { "acc-1": { until: Date.now() + 1000, reason: "rateLimit" } },
        ),
    );

    expect(screen.getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("レート制限による停止は理由がレート制限と表示される", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "rateLimit" } },
      );
    render(<AutoReloadPauseIndicator accounts={accounts} />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("dialog")).toHaveTextContent("レート制限");
  });

  it("複数のアカウントが停止していても表示は1つに集約され一覧に全アカウントが出る", () => {
    useAutoReloadStore.getState().setSnapshot(
      {},
      {
        "acc-1": { until: Date.now() + 1000, reason: "denied" },
        "acc-2": { until: Date.now() + 2000, reason: "rateLimit" },
      },
    );
    render(<AutoReloadPauseIndicator accounts={accounts} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("アカウントA");
    expect(dialog).toHaveTextContent("アカウントB");
  });

  it("Escキーを押すと閉じてカラム退避の解除が通知される", () => {
    const onOpenChange = vi.fn();
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    render(
      <AutoReloadPauseIndicator
        accounts={accounts}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("モバイル表示でもオーバーレイ内に内容が出る", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    render(<AutoReloadPauseIndicator accounts={accounts} isMobile />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("dialog")).toHaveTextContent("アカウントA");
  });

  it("操作要素がすべてアクセシブルネームを持つ", () => {
    useAutoReloadStore
      .getState()
      .setSnapshot(
        {},
        { "acc-1": { until: Date.now() + 1000, reason: "denied" } },
      );
    const { container } = render(
      <AutoReloadPauseIndicator accounts={accounts} />,
    );
    expectAccessibleControls(container);
  });
});
