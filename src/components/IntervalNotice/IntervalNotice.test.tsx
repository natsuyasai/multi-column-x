import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { expectNoJapanese } from "@/test-utils/japanese";
import { IntervalNotice } from "./IntervalNotice";

afterEach(async () => {
  await i18n.changeLanguage("ja");
});

describe("IntervalNotice", () => {
  it("visibleが真なら注意を表示する", () => {
    render(<IntervalNotice visible />);
    expect(screen.getByRole("note").textContent).toContain(
      "実際の更新間隔が設定より長くなることがあります",
    );
  });

  it("visibleが偽なら何も表示しない", () => {
    render(<IntervalNotice visible={false} />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("英語表示では日本語が残らない", async () => {
    await i18n.changeLanguage("en");
    const { container } = render(<IntervalNotice visible />);
    expectNoJapanese(container);
  });
});
