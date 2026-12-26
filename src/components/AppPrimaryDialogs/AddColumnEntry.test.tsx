import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_GLOBAL_SETTINGS } from "@/types";
import type { Account } from "@/types";
import { AddColumnEntry } from "./AddColumnEntry";

const account: Account = {
  id: "acc-1",
  label: "アカウントA",
  dataDirectory: "/data/a",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

function renderEntry(accounts: Account[]) {
  const handlers = {
    onAdd: vi.fn(),
    onCancel: vi.fn(),
    onOpenAccountManager: vi.fn(),
  };
  render(
    <AddColumnEntry
      accounts={accounts}
      globalSettings={DEFAULT_GLOBAL_SETTINGS}
      existingColumns={[]}
      {...handlers}
    />,
  );
  return handlers;
}

describe("AddColumnEntry", () => {
  it("アカウントがあれば、カラム追加のダイアログを開く", () => {
    renderEntry([account]);
    expect(
      screen.getByRole("dialog", { name: "カラムを追加" }),
    ).toBeInTheDocument();
  });

  it("アカウントが0件なら案内を出し、そこから外部URLのカラムを追加できる", () => {
    const { onAdd } = renderEntry([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "外部URLのカラムを追加" }),
    );
    fireEvent.change(screen.getByLabelText("URL"), {
      target: { value: "https://example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "追加" }));

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ pageType: "external" }),
    );
  });

  it("アカウントが0件の案内から、アカウント管理を開ける", () => {
    const { onOpenAccountManager } = renderEntry([]);
    fireEvent.click(
      screen.getByRole("button", { name: "アカウント管理を開く" }),
    );
    expect(onOpenAccountManager).toHaveBeenCalledOnce();
  });
});
