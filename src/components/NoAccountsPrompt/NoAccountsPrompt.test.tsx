import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import i18n from "@/i18n";
import { handleAndroidBack } from "@/lib/androidBackHandler";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import { NoAccountsPrompt } from "./NoAccountsPrompt";

describe("NoAccountsPrompt", () => {
  it("アカウント追加を促す文言が表示される", () => {
    render(
      <NoAccountsPrompt
        onOpenAccountManager={vi.fn()}
        onAddExternalColumn={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByText("先にアカウントを追加してください"),
    ).toBeInTheDocument();
  });

  it("アカウント管理を開くボタンで onOpenAccountManager が呼ばれる", () => {
    const onOpenAccountManager = vi.fn();
    render(
      <NoAccountsPrompt
        onOpenAccountManager={onOpenAccountManager}
        onAddExternalColumn={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("アカウント管理を開く"));
    expect(onOpenAccountManager).toHaveBeenCalledTimes(1);
  });

  it("案内文を名前にした非モーダルの region として公開される", () => {
    render(
      <NoAccountsPrompt
        onOpenAccountManager={vi.fn()}
        onAddExternalColumn={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const region = screen.getByRole("region", {
      name: "先にアカウントを追加してください",
    });
    expect(region).not.toHaveAttribute("aria-modal");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("ボタンにアクセシブルネームがある", () => {
    const { container } = render(
      <NoAccountsPrompt
        onOpenAccountManager={vi.fn()}
        onAddExternalColumn={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expectAccessibleControls(container);
  });

  describe("閉じる操作", () => {
    function renderPrompt() {
      const onClose = vi.fn();
      render(
        <NoAccountsPrompt
          onOpenAccountManager={vi.fn()}
          onAddExternalColumn={vi.fn()}
          onClose={onClose}
        />,
      );
      return onClose;
    }

    it("閉じるボタンで閉じる", () => {
      const onClose = renderPrompt();
      fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("Esc で閉じる", () => {
      const onClose = renderPrompt();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("端末の戻る操作で閉じる", () => {
      const onClose = renderPrompt();
      expect(handleAndroidBack()).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("表示言語", () => {
    afterEach(async () => {
      await i18n.changeLanguage("ja");
    });

    it("表示言語が英語のときアカウント未登録の案内に日本語の文言が表示されない", async () => {
      await i18n.changeLanguage("en");
      const { container } = render(
        <NoAccountsPrompt
          onOpenAccountManager={vi.fn()}
          onAddExternalColumn={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      expectNoJapanese(container);
      expect(screen.getByText("Add an account first")).toBeInTheDocument();
      expect(screen.getByText("Open account manager")).toBeInTheDocument();
    });
  });
});
