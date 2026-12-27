import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AccountManager } from "./AccountManager";

it("アカウント名の編集欄は100文字を超えて入力できない", () => {
  render(
    <AccountManager
      accounts={[
        {
          id: "acc-1",
          label: "アカウントA",
          dataDirectory: "/data/a",
          color: "#1d9bf0",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ]}
      onAddAccount={vi.fn()}
      onRemoveAccount={vi.fn()}
      onSetDefault={vi.fn()}
      onUpdateAccount={vi.fn()}
      onClose={vi.fn()}
      onReauthAccount={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByLabelText("アカウントA を編集"));
  expect(screen.getByLabelText("アカウント名")).toHaveAttribute(
    "maxlength",
    "100",
  );
});
