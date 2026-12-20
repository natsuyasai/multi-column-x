import { invoke } from "@tauri-apps/api/core";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileTabBar } from "@/components/MobileTabBar/MobileTabBar";
import { IPC_EVENTS } from "@/constants/ipc";
import { useAppStore } from "@/store/useAppStore";
import type { Account, Column } from "@/types";
import { DEFAULT_COLUMN_SETTINGS, DEFAULT_GLOBAL_SETTINGS } from "@/types";
import { useMobileColumns } from "./useMobileColumns";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

type ListenCallback = (event: { payload: string }) => void;
const capturedCallbacks = new Map<string, ListenCallback>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, cb: ListenCallback) => {
    capturedCallbacks.set(event, cb);
    return Promise.resolve(() => {});
  }),
}));

const account: Account = {
  id: "acc-1",
  label: "Account1",
  dataDirectory: "/data/acc-1",
  color: "#1d9bf0",
  createdAt: "2026-01-01T00:00:00Z",
};

const makeColumn = (id: string, label: string, order: number): Column => ({
  id,
  label,
  accountId: "acc-1",
  pageType: "home",
  width: 350,
  order,
  gridRow: 1,
  gridCol: order + 1,
  heightMode: "auto",
  settings: { ...DEFAULT_COLUMN_SETTINGS, autoReloadEnabled: false },
});

const columns = [
  makeColumn("col-a", "カラムA", 0),
  makeColumn("col-b", "カラムB", 1),
  makeColumn("col-c", "カラムC", 2),
];

const dialogOpenRef = { current: false };

function Harness() {
  const { activeColumnId, selectColumn } = useMobileColumns(dialogOpenRef);
  return (
    <MobileTabBar
      columns={columns}
      accounts={[account]}
      activeColumnId={activeColumnId}
      onSelectColumn={(id) => void selectColumn(id)}
      onAddColumn={() => {}}
      onAccountManager={() => {}}
      onAppSettings={() => {}}
      onOpenLinkPopup={() => {}}
      onComposeTweet={() => {}}
      onTabAction={() => {}}
      onDoubleTapColumn={() => {}}
      apiRateLimitMonitorEnabled={false}
      apiRateLimits={{}}
      onApiRateLimitPopoverOpenChange={() => {}}
      onAutoReloadPausePopoverOpenChange={() => {}}
    />
  );
}

describe("指で操作したカラムの選択とタブバー", () => {
  const originalWidth = window.innerWidth;
  const setWidth = (width: number) =>
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });

  afterEach(() => {
    setWidth(originalWidth);
  });

  beforeEach(() => {
    setWidth(800);
    vi.mocked(invoke).mockResolvedValue(undefined);
    capturedCallbacks.clear();
    localStorage.clear();
    useAppStore.setState({
      accounts: [account],
      columns,
      globalSettings: {
        ...DEFAULT_GLOBAL_SETTINGS,
        mobileTwoColumnEnabled: true,
        mobileColumnCount: 2,
      },
      isLoaded: true,
      isMobile: true,
      topBarExpanded: false,
      profileApiSupported: true,
    });
  });

  const tab = (label: string) =>
    screen.getByText(label).closest('[role="button"]');

  /** 非同期の切り替え処理の完了を待つ */
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("切り替え後はタブバーの選択表示が追従する", async () => {
    render(<Harness />);
    await act(async () => {
      screen.getByText("カラムA").click();
      await flush();
    });
    expect(tab("カラムA")).toHaveAttribute("aria-current", "true");

    await act(async () => {
      capturedCallbacks.get(IPC_EVENTS.MOBILE_COLUMN_TOUCHED)?.({
        payload: "col-b",
      });
      await flush();
    });

    expect(tab("カラムB")).toHaveAttribute("aria-current", "true");
    expect(tab("カラムA")).not.toHaveAttribute("aria-current");
  });
  it("画面外のタブが選択されるとタブ一覧がそのタブまでスクロールされる", async () => {
    const scrollLefts = new WeakMap<Element, number>();
    const originalRect = Element.prototype.getBoundingClientRect;
    const originalScrollLeft = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollLeft",
    );
    const rect = (left: number, right: number) =>
      ({ left, right, top: 0, bottom: 40 }) as DOMRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.className.includes("tabs")) return rect(0, 300);
      const parent = this.parentElement;
      const index = parent ? Array.from(parent.children).indexOf(this) : 0;
      const offset = parent ? (scrollLefts.get(parent) ?? 0) : 0;
      return rect(index * 150 - offset, index * 150 + 150 - offset);
    };
    Object.defineProperty(Element.prototype, "scrollLeft", {
      configurable: true,
      get(this: Element) {
        return scrollLefts.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        scrollLefts.set(this, value);
      },
    });
    try {
      render(<Harness />);
      await act(async () => {
        screen.getByText("カラムA").click();
        await flush();
      });
      await act(async () => {
        screen.getByText("カラムC").click();
        await flush();
      });
      const tabs = tab("カラムC")?.parentElement;
      expect(tabs?.scrollLeft).toBe(150);
    } finally {
      Element.prototype.getBoundingClientRect = originalRect;
      if (originalScrollLeft)
        Object.defineProperty(
          Element.prototype,
          "scrollLeft",
          originalScrollLeft,
        );
      else
        delete (Element.prototype as unknown as Record<string, unknown>)
          .scrollLeft;
    }
  });
});
