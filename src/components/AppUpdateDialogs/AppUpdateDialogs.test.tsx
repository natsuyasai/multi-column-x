import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppUpdater } from "@/hooks/useAppUpdater";
import type { useH264Setup } from "@/hooks/useH264Setup";
import type { useWhatsNew } from "@/hooks/useWhatsNew";
import { openReleasePage } from "@/services/releasePage";
import { createUpdater, type AppUpdate } from "@/services/updater";
import { AppUpdateDialogs } from "./AppUpdateDialogs";

vi.mock("@/services/updater", () => ({ createUpdater: vi.fn() }));
vi.mock("@/services/releasePage", () => ({ openReleasePage: vi.fn() }));

const HOUR = 60 * 60 * 1000;
const T0 = new Date("2026-12-16T00:00:00Z").getTime();

const whatsNew = { selection: null, dismiss: vi.fn() } as ReturnType<
  typeof useWhatsNew
>;
const h264Setup = {
  isDialogOpen: false,
} as unknown as ReturnType<typeof useH264Setup>;

// 本物の useAppUpdater と AppUpdateDialogs を組み合わせたアプリの起動の代わり
const App: React.FC = () => {
  const updater = useAppUpdater(false, true);
  return (
    <AppUpdateDialogs
      updater={updater}
      whatsNew={whatsNew}
      h264Setup={h264Setup}
      onOpenReleasePage={vi.fn()}
    />
  );
};

// 公開中の最新バージョンを version として起動し、起動時のチェックが解決し終えるまで待つ
async function launch(version: string, extra: Partial<AppUpdate> = {}) {
  const check = vi.fn().mockResolvedValue({ version, ...extra });
  const install = vi.fn();
  vi.mocked(createUpdater).mockReturnValue({ check, install });
  const view = render(<App />);
  await waitFor(() => expect(check).toHaveBeenCalled());
  // check の解決と state 反映を待ち切る
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return view;
}

const dialogVisible = () => screen.queryByRole("dialog") !== null;

describe("更新ダイアログの選択と起動時の表示", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("後でを押すと次回起動時に再び更新ダイアログが表示される", async () => {
    const first = await launch("1.2.0");
    expect(await screen.findByText("バージョン 1.2.0")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "後で" }));
    expect(dialogVisible()).toBe(false);
    first.unmount();

    await launch("1.2.0");
    expect(await screen.findByText("バージョン 1.2.0")).toBeInTheDocument();
  });

  it("Escで閉じると次回起動時に再び更新ダイアログが表示される", async () => {
    const first = await launch("1.2.0");
    expect(await screen.findByText("バージョン 1.2.0")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(dialogVisible()).toBe(false);
    first.unmount();

    await launch("1.2.0");
    expect(await screen.findByText("バージョン 1.2.0")).toBeInTheDocument();
  });

  it("しばらく表示しないを押すと72時間が経過するまで起動時に表示されない", async () => {
    const first = await launch("1.2.0");
    await screen.findByText("バージョン 1.2.0");
    fireEvent.click(
      screen.getByRole("button", { name: "しばらく表示しない（3日間）" }),
    );
    expect(dialogVisible()).toBe(false);
    first.unmount();

    vi.setSystemTime(T0 + 71 * HOUR + 59 * 60 * 1000);
    await launch("1.2.0");
    expect(dialogVisible()).toBe(false);
  });

  it("しばらく表示しないを押してから72時間が経過すると起動時に表示される", async () => {
    const first = await launch("1.2.0");
    await screen.findByText("バージョン 1.2.0");
    fireEvent.click(
      screen.getByRole("button", { name: "しばらく表示しない（3日間）" }),
    );
    first.unmount();

    vi.setSystemTime(T0 + 72 * HOUR);
    await launch("1.2.0");
    expect(await screen.findByText("バージョン 1.2.0")).toBeInTheDocument();
  });

  it("しばらく表示しない期間中はさらに新しいバージョンが出ても起動時に表示されない", async () => {
    const first = await launch("1.2.0");
    await screen.findByText("バージョン 1.2.0");
    fireEvent.click(
      screen.getByRole("button", { name: "しばらく表示しない（3日間）" }),
    );
    first.unmount();

    vi.setSystemTime(T0 + 25 * HOUR);
    await launch("1.3.0");
    expect(dialogVisible()).toBe(false);
  });

  it("このバージョンをスキップを押すと以後の起動時にそのバージョンは表示されない", async () => {
    const first = await launch("1.2.0");
    await screen.findByText("バージョン 1.2.0");
    fireEvent.click(
      screen.getByRole("button", { name: "このバージョンをスキップ" }),
    );
    expect(dialogVisible()).toBe(false);
    first.unmount();

    vi.setSystemTime(T0 + 100 * 24 * HOUR);
    await launch("1.2.0");
    expect(dialogVisible()).toBe(false);
  });

  it("スキップした後に次のバージョンが出ると起動時に表示される", async () => {
    const first = await launch("1.2.0");
    await screen.findByText("バージョン 1.2.0");
    fireEvent.click(
      screen.getByRole("button", { name: "このバージョンをスキップ" }),
    );
    first.unmount();

    await launch("1.3.0");
    expect(await screen.findByText("バージョン 1.3.0")).toBeInTheDocument();
  });
});

describe("リリースページから入れる更新（deb 版）", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  const openButton = () =>
    screen.getByRole("button", { name: "リリースページを開く" });

  it("リリースページを開くを押すとリリースページが開きダイアログは残る", async () => {
    vi.mocked(openReleasePage).mockResolvedValue();
    await launch("1.2.0", { viaReleasePage: true });

    await act(async () => fireEvent.click(openButton()));

    expect(openReleasePage).toHaveBeenCalledOnce();
    const updater = vi.mocked(createUpdater).mock.results[0].value;
    expect(updater.install).not.toHaveBeenCalled();
    expect(openButton()).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("リリースページを開けないとき失敗が表示されもう一度押せる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(openReleasePage)
      .mockRejectedValueOnce(new Error("no browser"))
      .mockResolvedValue();
    await launch("1.2.0", { viaReleasePage: true });

    await act(async () => fireEvent.click(openButton()));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "リリースページを開けませんでした",
    );

    await act(async () => fireEvent.click(openButton()));
    expect(openReleasePage).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
