import { render, screen, fireEvent, act } from "@testing-library/react";
import type React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import i18n from "@/i18n";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import type { Account } from "../../types";
import { ConfirmDialog } from "../ConfirmDialog/ConfirmDialog";
import { AccountManager } from "./AccountManager";

const mockAccounts: Account[] = [
  {
    id: "acc-1",
    label: "アカウントA",
    dataDirectory: "/data/a",
    color: "#1d9bf0",
    createdAt: "2026-05-02T00:00:00Z",
  },
];

describe("AccountManager", () => {
  it("アカウント一覧が表示される", () => {
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    expect(screen.getByText("アカウントA")).toBeInTheDocument();
  });

  it("名前を編集して保存できる", () => {
    const onUpdateAccount = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={onUpdateAccount}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を編集"));
    const input = screen.getByLabelText("アカウント名");
    fireEvent.change(input, { target: { value: "推し垢" } });
    fireEvent.click(screen.getByText("保存"));
    expect(onUpdateAccount).toHaveBeenCalledWith("acc-1", { label: "推し垢" });
  });

  it("編集をキャンセルすると変更が破棄される", () => {
    const onUpdateAccount = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={onUpdateAccount}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を編集"));
    const input = screen.getByLabelText("アカウント名");
    fireEvent.change(input, { target: { value: "変更中" } });
    fireEvent.click(screen.getByText("キャンセル"));
    expect(onUpdateAccount).not.toHaveBeenCalled();
    expect(screen.getByText("アカウントA")).toBeInTheDocument();
  });

  it("色を変更できる", () => {
    const onUpdateAccount = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={onUpdateAccount}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を編集"));
    fireEvent.click(screen.getByLabelText("色を黄に変更"));
    expect(onUpdateAccount).toHaveBeenCalledWith("acc-1", {
      color: "#e5c07b",
    });
  });

  it("色ボタンは色名で読み上げられ16進コードを含まない", () => {
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を編集"));
    for (const name of ["青", "黄", "緑", "紫", "赤", "水色", "青緑", "灰色"]) {
      expect(
        screen.getByRole("button", { name: `色を${name}に変更` }),
      ).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /#/ })).not.toBeInTheDocument();
  });

  it("削除ボタンでonRemoveAccountが呼ばれる", () => {
    const onRemoveAccount = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={onRemoveAccount}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を削除"));
    expect(onRemoveAccount).toHaveBeenCalledWith("acc-1");
  });

  it("再認証ボタンでonReauthAccountが呼ばれる", () => {
    const onReauthAccount = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={onReauthAccount}
      />,
    );
    fireEvent.click(screen.getByLabelText("アカウントA を再認証"));
    expect(onReauthAccount).toHaveBeenCalledWith("acc-1");
  });

  it("デフォルトアカウントのスターボタンに star SVG が表示される", () => {
    const { container } = render(
      <AccountManager
        accounts={mockAccounts}
        defaultAccountId="acc-1"
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    expect(
      container.querySelector('[data-testid="icon-star"]'),
    ).toBeInTheDocument();
  });

  it("非デフォルトアカウントのスターボタンに star-outline SVG が表示される", () => {
    const otherAccount: Account = {
      id: "acc-2",
      label: "アカウントB",
      dataDirectory: "/data/b",
      color: "#e0245e",
      createdAt: "2026-05-02T00:00:00Z",
    };
    const { container } = render(
      <AccountManager
        accounts={[mockAccounts[0], otherAccount]}
        defaultAccountId="acc-1"
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    expect(
      container.querySelector('[data-testid="icon-star-outline"]'),
    ).toBeInTheDocument();
  });

  it("Escキーでoncloseが呼ばれる", () => {
    const onClose = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={onClose}
        onReauthAccount={vi.fn()}
      />,
    );
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ネイティブの閉じる要求(cancel)でもoncloseが呼ばれ、ダイアログは自動で閉じられない", () => {
    const onClose = vi.fn();
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={onClose}
        onReauthAccount={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const notPrevented = fireEvent(
      dialog,
      new Event("cancel", { cancelable: true }),
    );
    expect(onClose).toHaveBeenCalledOnce();
    expect(notPrevented).toBe(false);
    expect(dialog).toHaveAttribute("open");
  });

  it("ダイアログを開くと閉じるボタンにフォーカスが当たる", () => {
    render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "閉じる" })).toHaveFocus();
  });

  it("パネル閉じるボタンに close SVG が表示される", () => {
    const { container } = render(
      <AccountManager
        accounts={mockAccounts}
        onAddAccount={vi.fn()}
        onRemoveAccount={vi.fn()}
        onSetDefault={vi.fn()}
        onUpdateAccount={vi.fn()}
        onClose={vi.fn()}
        onReauthAccount={vi.fn()}
      />,
    );
    expect(
      container
        .querySelector('[aria-label="閉じる"]')
        ?.querySelector('[data-testid="icon-close"]'),
    ).toBeInTheDocument();
  });

  describe("ダイアログのアクセシビリティ", () => {
    const secondAccount: Account = {
      id: "acc-2",
      label: "アカウントB",
      dataDirectory: "/data/b",
      color: "#e0245e",
      createdAt: "2026-05-02T00:00:00Z",
    };
    const renderManager = (
      props: Partial<React.ComponentProps<typeof AccountManager>> = {},
    ) =>
      render(
        <AccountManager
          accounts={[mockAccounts[0], secondAccount]}
          defaultAccountId="acc-1"
          onAddAccount={vi.fn()}
          onRemoveAccount={vi.fn()}
          onSetDefault={vi.fn()}
          onUpdateAccount={vi.fn()}
          onClose={vi.fn()}
          onReauthAccount={vi.fn()}
          {...props}
        />,
      );

    it("見出しがダイアログの名前になり aria-modal が付く", () => {
      renderManager();
      expect(
        screen.getByRole("dialog", { name: "アカウント管理" }),
      ).toHaveAttribute("aria-modal", "true");
    });

    it("一覧と編集中のすべてのボタン・入力欄にアクセシブルネームがある", () => {
      const { container } = renderManager();
      expectAccessibleControls(container);

      fireEvent.click(screen.getByLabelText("アカウントA を編集"));
      expectAccessibleControls(container);
    });

    it("メインのアカウントは色だけでなく押下状態でも伝わる", () => {
      renderManager();
      expect(
        screen.getByRole("button", { name: /アカウントA/, pressed: true }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /アカウントB を/, pressed: false }),
      ).toBeInTheDocument();
    });

    it("編集中の現在の色は色だけでなく押下状態でも伝わる", () => {
      renderManager();
      fireEvent.click(screen.getByLabelText("アカウントA を編集"));

      expect(
        screen.getByRole("button", {
          name: "色を青に変更",
          pressed: true,
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "色を黄に変更",
          pressed: false,
        }),
      ).toBeInTheDocument();
    });

    it("開く前にフォーカスしていた要素へフォーカスが戻る", () => {
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      opener.focus();

      const { unmount } = renderManager();
      expect(screen.getByRole("button", { name: "閉じる" })).toHaveFocus();
      unmount();

      expect(opener).toHaveFocus();
      opener.remove();
    });

    it("確認ダイアログを重ねて閉じても管理画面の操作ボタンへフォーカスが戻る", () => {
      renderManager();
      const removeButton = screen.getByLabelText("アカウントA を削除");
      removeButton.focus();

      const confirm = render(
        <ConfirmDialog
          message="削除しますか？"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
      screen.getByRole("button", { name: "OK" }).focus();
      confirm.unmount();

      expect(removeButton).toHaveFocus();
    });

    it("重なった確認ダイアログでEscを押すと確認だけが閉じ、アカウント管理は開いたままになる", () => {
      const onClose = vi.fn();
      const onCancel = vi.fn();
      render(
        <>
          <AccountManager
            accounts={[mockAccounts[0], secondAccount]}
            defaultAccountId="acc-1"
            onAddAccount={vi.fn()}
            onRemoveAccount={vi.fn()}
            onSetDefault={vi.fn()}
            onUpdateAccount={vi.fn()}
            onClose={onClose}
            onReauthAccount={vi.fn()}
          />
          <ConfirmDialog
            variant="danger"
            message="削除しますか？"
            onConfirm={vi.fn()}
            onCancel={onCancel}
          />
        </>,
      );
      // 最前面は後から開いた確認ダイアログ（取り消せない操作なのでキャンセル側にフォーカス）
      expect(screen.getByRole("button", { name: "キャンセル" })).toHaveFocus();

      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

      expect(onCancel).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      expect(
        screen.getByRole("dialog", { name: "アカウント管理" }),
      ).toHaveAttribute("open");
    });
  });

  describe("表示言語", () => {
    afterEach(async () => {
      await i18n.changeLanguage("ja");
    });

    const englishAccounts: Account[] = [
      { ...mockAccounts[0], id: "acc-en-1", label: "Main" },
      { ...mockAccounts[0], id: "acc-en-2", label: "Sub", color: "#00ba7c" },
    ];

    const renderManager = (accounts: Account[]) =>
      render(
        <AccountManager
          accounts={accounts}
          defaultAccountId="acc-en-1"
          onAddAccount={vi.fn()}
          onRemoveAccount={vi.fn()}
          onSetDefault={vi.fn()}
          onUpdateAccount={vi.fn()}
          onClose={vi.fn()}
          onReauthAccount={vi.fn()}
        />,
      );

    it("表示言語が英語のときアカウント管理に日本語の文言が表示されない（アカウント0件）", async () => {
      await i18n.changeLanguage("en");
      const { container } = renderManager([]);
      expectNoJapanese(container);
      expect(screen.getByText("No accounts")).toBeInTheDocument();
      expect(screen.getByText("+ Add account")).toBeInTheDocument();
    });

    it("表示言語が英語のときアカウント管理に日本語の文言が表示されない（複数件・編集中）", async () => {
      await i18n.changeLanguage("en");
      const { container } = renderManager(englishAccounts);
      expectNoJapanese(container);
      expect(screen.getByText("Manage accounts")).toBeInTheDocument();
      expect(screen.getByLabelText("Edit Main")).toBeInTheDocument();
      expect(screen.getByLabelText("Re-authenticate Sub")).toBeInTheDocument();
      expect(screen.getByLabelText("Delete Sub")).toBeInTheDocument();
      expect(screen.getByLabelText("Set Main as default")).toBeInTheDocument();

      fireEvent.click(screen.getByLabelText("Edit Main"));
      expectNoJapanese(container);
      expect(screen.getByLabelText("Account name")).toBeInTheDocument();
      expect(screen.getByText("Cancel")).toBeInTheDocument();
      expect(screen.getByText("Save")).toBeInTheDocument();
    });

    it("アカウント管理を開いたまま表示言語を切り替えると開いている画面の文言も切り替わる", async () => {
      renderManager([{ ...mockAccounts[0], id: "acc-en-1", label: "Main" }]);
      expect(screen.getByText("アカウント管理")).toBeInTheDocument();
      expect(screen.getByLabelText("Main を編集")).toBeInTheDocument();

      await act(async () => {
        await i18n.changeLanguage("en");
      });

      expect(screen.getByText("Manage accounts")).toBeInTheDocument();
      expect(screen.getByLabelText("Edit Main")).toBeInTheDocument();
      expect(screen.queryByText("アカウント管理")).not.toBeInTheDocument();
    });
  });
});
