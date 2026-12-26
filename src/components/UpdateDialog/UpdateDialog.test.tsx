import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { expectAccessibleControls } from "@/test-utils/a11y";
import { expectNoJapanese } from "@/test-utils/japanese";
import { UpdateDialog } from "./UpdateDialog";

describe("UpdateDialog", () => {
  const update = { version: "1.2.0", notes: "バグ修正" };

  it("新バージョンとリリースノートを表示する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText(/1\.2\.0/)).toBeInTheDocument();
    expect(screen.getByText(/バグ修正/)).toBeInTheDocument();
  });

  it("更新があるときは更新ダイアログが表示される", () => {
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("更新するでonInstallを呼ぶ", () => {
    const onInstall = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={onInstall}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "更新する" }));
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it("リリースページから入れる更新では更新するの代わりにリリースページを開くを出す", () => {
    const onInstall = vi.fn();
    render(
      <UpdateDialog
        update={{ ...update, viaReleasePage: true }}
        installing={false}
        onInstall={onInstall}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "更新する" })).toBeNull();
    expect(screen.getByText(/新しい \.deb をダウンロード/)).toBeInTheDocument();
    for (const name of [
      "後で",
      "しばらく表示しない（3日間）",
      "このバージョンをスキップ",
    ]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    fireEvent.click(
      screen.getByRole("button", { name: "リリースページを開く" }),
    );
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it("後でonLaterを呼ぶ", () => {
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={onLater}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "後で" }));
    expect(onLater).toHaveBeenCalledOnce();
  });

  it("更新があるとき4つの選択肢が表示される", () => {
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    for (const name of [
      "更新する",
      "後で",
      "しばらく表示しない（3日間）",
      "このバージョンをスキップ",
    ]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
  });

  it("しばらく表示しないを押すとonSnoozeだけを呼ぶ", () => {
    const onSnooze = vi.fn();
    const onSkip = vi.fn();
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={onLater}
        onSnooze={onSnooze}
        onSkip={onSkip}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "しばらく表示しない（3日間）" }),
    );
    expect(onSnooze).toHaveBeenCalledOnce();
    expect(onSkip).not.toHaveBeenCalled();
    expect(onLater).not.toHaveBeenCalled();
  });

  it("このバージョンをスキップを押すとonSkipだけを呼ぶ", () => {
    const onSnooze = vi.fn();
    const onSkip = vi.fn();
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        onInstall={vi.fn()}
        onLater={onLater}
        onSnooze={onSnooze}
        onSkip={onSkip}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "このバージョンをスキップ" }),
    );
    expect(onSkip).toHaveBeenCalledOnce();
    expect(onSnooze).not.toHaveBeenCalled();
    expect(onLater).not.toHaveBeenCalled();
  });

  it("installing中は更新ボタンを無効化する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={true}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /更新/ })).toBeDisabled();
  });

  it("ダウンロード進捗を%と進捗バーで表示する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={true}
        progress={{ phase: "downloading", downloaded: 500, total: 1000 }}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText(/ダウンロード中.*50%/)).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "50");
  });

  it("totalが不明な場合は不確定のダウンロード状態を表示する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={true}
        progress={{ phase: "downloading", downloaded: 0, total: null }}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText(/ダウンロード中/)).toBeInTheDocument();
    const bar = screen.getByRole("progressbar");
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });

  it("インストール中フェーズを表示する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={true}
        progress={{ phase: "installing" }}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText(/インストール中/)).toBeInTheDocument();
  });

  it("再起動中フェーズを表示する", () => {
    render(
      <UpdateDialog
        update={update}
        installing={true}
        progress={{ phase: "restarting" }}
        onInstall={vi.fn()}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByText(/再起動中/)).toBeInTheDocument();
  });

  it("インストールに失敗したときはエラーが表示され、再度インストールを試せる", () => {
    const onInstall = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        installError="更新のインストールに失敗しました。時間をおいて再度お試しください。"
        onInstall={onInstall}
        onLater={vi.fn()}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "更新のインストールに失敗しました。時間をおいて再度お試しください。",
    );
    const installButton = screen.getByRole("button", { name: "更新する" });
    expect(installButton).toBeEnabled();
    fireEvent.click(installButton);
    expect(onInstall).toHaveBeenCalledOnce();
  });

  it("インストーラを開いた後は案内が表示され、もう一度インストールするか後にするかを選べる", () => {
    const onInstall = vi.fn();
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={false}
        progress={{ phase: "awaitingInstall" }}
        onInstall={onInstall}
        onLater={onLater}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/インストール画面を開きました/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "もう一度インストール" }),
    );
    expect(onInstall).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "後で" }));
    expect(onLater).toHaveBeenCalledOnce();
  });

  it("ダウンロードが進まないときは「後で」とEscだけで閉じられる", () => {
    const onLater = vi.fn();
    render(
      <UpdateDialog
        update={update}
        installing={true}
        progress={{ phase: "stalled" }}
        onInstall={vi.fn()}
        onLater={onLater}
        onSnooze={vi.fn()}
        onSkip={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/ダウンロードが進んでいません/),
    ).toBeInTheDocument();
    for (const name of [
      "このバージョンをスキップ",
      "しばらく表示しない（3日間）",
      "更新中...",
    ]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    fireEvent.click(screen.getByRole("button", { name: "後で" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onLater).toHaveBeenCalledTimes(2);
  });

  describe("ダイアログのアクセシビリティ", () => {
    const renderDialog = (
      props: Partial<{
        installing: boolean;
        installError: string;
        onInstall: () => void;
        onLater: () => void;
        onSnooze: () => void;
        onSkip: () => void;
      }> = {},
    ) =>
      render(
        <UpdateDialog
          update={update}
          installing={props.installing ?? false}
          installError={props.installError}
          onInstall={props.onInstall ?? vi.fn()}
          onLater={props.onLater ?? vi.fn()}
          onSnooze={props.onSnooze ?? vi.fn()}
          onSkip={props.onSkip ?? vi.fn()}
        />,
      );

    it("見出しがダイアログの名前になり aria-modal が付く", () => {
      renderDialog();
      expect(
        screen.getByRole("dialog", { name: "新しいバージョンがあります" }),
      ).toHaveAttribute("aria-modal", "true");
    });

    it("更新ダイアログ(インストール前)を開くと更新するボタンにフォーカスが当たる", () => {
      renderDialog();
      expect(screen.getByRole("button", { name: "更新する" })).toHaveFocus();
    });

    it("更新のインストール中はダイアログ本体にフォーカスが当たる", () => {
      renderDialog({ installing: true });
      expect(screen.getByRole("dialog")).toHaveFocus();
    });

    it("インストールが始まるとボタンから外れたフォーカスがダイアログ本体に移る", () => {
      const props = {
        update,
        onInstall: vi.fn(),
        onLater: vi.fn(),
        onSnooze: vi.fn(),
        onSkip: vi.fn(),
      };
      const { rerender } = render(
        <UpdateDialog {...props} installing={false} />,
      );
      expect(screen.getByRole("button", { name: "更新する" })).toHaveFocus();

      rerender(<UpdateDialog {...props} installing={true} />);

      expect(screen.getByRole("dialog")).toHaveFocus();
    });

    it("Escapeで後でと同じく閉じる", () => {
      const onLater = vi.fn();
      renderDialog({ onLater });
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
      expect(onLater).toHaveBeenCalledOnce();
    });

    it("ネイティブの閉じる要求(cancel)でも後でと同じく閉じる", () => {
      const onLater = vi.fn();
      renderDialog({ onLater });
      fireEvent(
        screen.getByRole("dialog"),
        new Event("cancel", { cancelable: true }),
      );
      expect(onLater).toHaveBeenCalledOnce();
    });

    it("更新のインストール中はEscapeを押してもダイアログが閉じない", () => {
      const onLater = vi.fn();
      renderDialog({ installing: true, onLater });
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
      expect(onLater).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toHaveAttribute("open");
    });

    it("更新のインストール中はネイティブの閉じる要求(cancel)でも閉じない", () => {
      const onLater = vi.fn();
      renderDialog({ installing: true, onLater });
      const dialog = screen.getByRole("dialog");
      const notPrevented = fireEvent(
        dialog,
        new Event("cancel", { cancelable: true }),
      );
      expect(onLater).not.toHaveBeenCalled();
      expect(notPrevented).toBe(false);
      expect(dialog).toHaveAttribute("open");
    });

    it("すべてのボタンと進捗バーにアクセシブルネームがある", () => {
      const { container } = render(
        <UpdateDialog
          update={update}
          installing={true}
          progress={{ phase: "installing" }}
          onInstall={vi.fn()}
          onLater={vi.fn()}
          onSnooze={vi.fn()}
          onSkip={vi.fn()}
        />,
      );
      expectAccessibleControls(container);
      expect(
        screen.getByRole("progressbar", { name: "更新の進捗" }),
      ).toBeInTheDocument();
    });

    it("閉じたあと開く前にフォーカスしていた要素へフォーカスが戻る", () => {
      const opener = document.createElement("button");
      document.body.appendChild(opener);
      opener.focus();

      const { unmount } = renderDialog();
      expect(screen.getByRole("button", { name: "更新する" })).toHaveFocus();
      unmount();

      expect(opener).toHaveFocus();
      opener.remove();
    });

    it("エラーは色だけでなくアイコンと接頭ラベルでも伝える", () => {
      renderDialog({ installError: "更新に失敗しました" });
      const alert = screen.getByRole("alert");
      expect(within(alert).getByText("エラー:")).toBeInTheDocument();
      expect(alert.querySelector('[aria-hidden="true"]')).not.toBeNull();
    });

    it("更新中は4つの選択肢が押せずEscでも閉じない", () => {
      const onInstall = vi.fn();
      const onLater = vi.fn();
      const onSnooze = vi.fn();
      const onSkip = vi.fn();
      renderDialog({ installing: true, onInstall, onLater, onSnooze, onSkip });

      const buttons = [
        screen.getByRole("button", { name: "このバージョンをスキップ" }),
        screen.getByRole("button", { name: "しばらく表示しない（3日間）" }),
        screen.getByRole("button", { name: "後で" }),
        screen.getByRole("button", { name: "更新中..." }),
      ];
      for (const button of buttons) {
        expect(button).toBeDisabled();
        fireEvent.click(button);
      }
      fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });

      expect(onSkip).not.toHaveBeenCalled();
      expect(onSnooze).not.toHaveBeenCalled();
      expect(onLater).not.toHaveBeenCalled();
      expect(onInstall).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toHaveAttribute("open");
    });
  });

  describe("表示言語", () => {
    afterEach(async () => {
      await i18n.changeLanguage("ja");
    });

    const englishUpdate = { version: "1.2.0", notes: "Bug fixes" };

    it("表示言語が英語のとき更新ダイアログに日本語の文言が表示されない（更新あり・更新中）", async () => {
      await i18n.changeLanguage("en");
      const { container, rerender } = render(
        <UpdateDialog
          update={englishUpdate}
          installing={false}
          onInstall={vi.fn()}
          onLater={vi.fn()}
          onSnooze={vi.fn()}
          onSkip={vi.fn()}
        />,
      );
      expectNoJapanese(container);
      expect(
        screen.getByText("A new version is available"),
      ).toBeInTheDocument();
      expect(screen.getByText("Version 1.2.0")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Later" })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Update" }),
      ).toBeInTheDocument();

      rerender(
        <UpdateDialog
          update={englishUpdate}
          installing={true}
          onInstall={vi.fn()}
          onLater={vi.fn()}
          onSnooze={vi.fn()}
          onSkip={vi.fn()}
        />,
      );
      expectNoJapanese(container);
      expect(
        screen.getByRole("button", { name: "Updating..." }),
      ).toBeDisabled();
    });

    it("表示言語が英語のとき4つの選択肢が英語で表示される", async () => {
      await i18n.changeLanguage("en");
      const { container } = render(
        <UpdateDialog
          update={englishUpdate}
          installing={false}
          onInstall={vi.fn()}
          onLater={vi.fn()}
          onSnooze={vi.fn()}
          onSkip={vi.fn()}
        />,
      );
      expectNoJapanese(container);
      for (const name of [
        "Update",
        "Later",
        "Don't show for 3 days",
        "Skip this version",
      ]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
    });

    it("表示言語が英語のとき更新ダイアログの進捗表示に日本語の文言が表示されない", async () => {
      await i18n.changeLanguage("en");
      const progresses = [
        {
          progress: { phase: "downloading", downloaded: 50, total: 100 },
          text: "Downloading... 50%",
        },
        {
          progress: { phase: "downloading", downloaded: 0, total: null },
          text: "Downloading...",
        },
        { progress: { phase: "installing" }, text: "Installing..." },
        { progress: { phase: "restarting" }, text: "Restarting..." },
        {
          progress: { phase: "stalled" },
          text: "The download is not progressing. You can close this with Later. If it resumes, the update continues and the app restarts.",
        },
      ] as const;
      for (const { progress, text } of progresses) {
        const { container, unmount } = render(
          <UpdateDialog
            update={englishUpdate}
            installing={true}
            progress={progress}
            installError="Install failed."
            onInstall={vi.fn()}
            onLater={vi.fn()}
            onSnooze={vi.fn()}
            onSkip={vi.fn()}
          />,
        );
        expectNoJapanese(container);
        expect(screen.getByText(text)).toBeInTheDocument();
        expect(
          screen.getByRole("progressbar", { name: "Update progress" }),
        ).toBeInTheDocument();
        unmount();
      }
    });

    it("更新ダイアログを開いたまま表示言語を切り替えると開いている画面の文言も切り替わる", async () => {
      render(
        <UpdateDialog
          update={englishUpdate}
          installing={true}
          progress={{ phase: "installing" }}
          onInstall={vi.fn()}
          onLater={vi.fn()}
          onSnooze={vi.fn()}
          onSkip={vi.fn()}
        />,
      );
      expect(
        screen.getByText("新しいバージョンがあります"),
      ).toBeInTheDocument();
      expect(screen.getByText("インストール中...")).toBeInTheDocument();

      await act(async () => {
        await i18n.changeLanguage("en");
      });

      expect(
        screen.getByText("A new version is available"),
      ).toBeInTheDocument();
      expect(screen.getByText("Installing...")).toBeInTheDocument();
      expect(
        screen.queryByText("新しいバージョンがあります"),
      ).not.toBeInTheDocument();
    });
  });
});
