import { describe, expect, it } from "vitest";
import type { GlobalSettings } from "../../types";
import {
  createSettingsDraft,
  toColumnDefaults,
  toGlobalSettingsPatch,
} from "./settingsDraft";

const baseGlobalSettings: GlobalSettings = {
  theme: "dark",
  customCSS: "",
  windowBounds: { x: 0, y: 0, width: 1400, height: 900 },
  defaultAutoReloadEnabled: true,
  defaultAutoReloadInterval: 600,
  defaultShowCountdown: true,
  defaultHideHeaderEnabled: true,
  defaultHideTweetInputEnabled: true,
  defaultShowCustomMenu: false,
  defaultScrollPosRestoreEnabled: false,
  defaultColumnCustomCSS: "",
  popupEscCloseEnabled: true,
  composeKeepOpen: true,
  videoAutoPlayStopEnabled: true,
  imagePopupEnabled: true,
  videoPopupEnabled: true,
  mediaPreviewEnabled: false,
  mediaPreviewMaxSize: "large",
  mediaPreviewWhileInactive: false,
  mediaPreviewSound: true,
  popupWindowBoundsMode: "fixed",
  smallImageEnabled: false,
  smallImageWidth: "50%",
  blurImageEnabled: false,
  blurImageAmount: "10px",
  hideAdEnabled: true,
  hideGrokButtonEnabled: false,
  apiRateLimitMonitorEnabled: true,
  autoReloadTiming: "jitter",
  autoReloadSkipWhenInactive: false,
  autoReloadSkipWhenMinimized: true,
  autoReloadSkipHiddenColumns: false,
  autoReloadAccountMaxStarts: 4,
  columnSuspendEnabled: false,
  columnScale: "default",
  uiScale: "auto",
  language: "auto",
  useXAppForCompose: false,
  mobileSwipeAreaEnabled: true,
  mobileSwipeAreaHeight: 28,
  mobileSwipeAreaOpacity: 50,
  mobileTwoColumnEnabled: true,
  mobileColumnCount: 2,
  presets: [],
  ngWords: [],
  repostHiddenUserIds: [],
  pendingDataDirectoryDeletions: [],
  hardwareVideoDecodeEnabled: true,
  h264DownloadPromptDismissed: false,
  linuxNativeWaylandEnabled: false,
};

describe("toGlobalSettingsPatch", () => {
  it("draftの全項目がパッチに含まれる（表示サイズ・テーマの上書きは含まない）", () => {
    const draft = createSettingsDraft(baseGlobalSettings);
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: ["spam"],
      repostHiddenUserIds: ["user_a"],
    });
    expect(patch).toEqual({
      defaultAutoReloadEnabled: true,
      defaultAutoReloadInterval: 600,
      defaultShowCountdown: true,
      defaultHideHeaderEnabled: true,
      defaultHideTweetInputEnabled: true,
      defaultShowCustomMenu: false,
      defaultScrollPosRestoreEnabled: false,
      defaultColumnCustomCSS: "",
      popupEscCloseEnabled: true,
      composeKeepOpen: true,
      videoAutoPlayStopEnabled: true,
      hardwareVideoDecodeEnabled: true,
      linuxNativeWaylandEnabled: false,
      imagePopupEnabled: true,
      videoPopupEnabled: true,
      mediaPreviewEnabled: false,
      mediaPreviewMaxSize: "large",
      mediaPreviewWhileInactive: false,
      mediaPreviewSound: true,
      popupWindowBoundsMode: "fixed",
      smallImageEnabled: false,
      smallImageWidth: "50%",
      blurImageEnabled: false,
      blurImageAmount: "10px",
      hideAdEnabled: true,
      hideGrokButtonEnabled: false,
      apiRateLimitMonitorEnabled: true,
      autoReloadTiming: "jitter",
      autoReloadSkipWhenInactive: false,
      autoReloadSkipWhenMinimized: true,
      autoReloadSkipHiddenColumns: false,
      columnSuspendEnabled: false,
      autoReloadAccountMaxStarts: 4,
      language: "auto",
      useXAppForCompose: false,
      mobileSwipeAreaEnabled: true,
      mobileSwipeAreaHeight: 28,
      mobileSwipeAreaOpacity: 50,
      mobileTwoColumnEnabled: true,
      mobileColumnCount: 2,
      ngWords: ["spam"],
      repostHiddenUserIds: ["user_a"],
    });
  });

  it("未対応の言語設定が保存されていてもdraftでは自動に正規化される", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      language: "fr" as GlobalSettings["language"],
    });
    expect(draft.language).toBe("auto");
  });

  it("言語設定は上書きチェック無しで常にパッチへ含まれる", () => {
    for (const language of ["auto", "ja", "en"] as const) {
      const draft = createSettingsDraft({ ...baseGlobalSettings, language });
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.language).toBe(language);
    }
  });

  it("mediaPreviewMaxSizeが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of ["small", "medium", "large"] as const) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        mediaPreviewMaxSize: value,
      });
      expect(draft.mediaPreviewMaxSize).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.mediaPreviewMaxSize).toBe(value);
    }
  });

  it("未知の最大サイズが保存されていてもdraftでは大に正規化される", () => {
    for (const value of ["", "huge", 60, null, undefined]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        mediaPreviewMaxSize:
          value as unknown as GlobalSettings["mediaPreviewMaxSize"],
      });
      expect(draft.mediaPreviewMaxSize).toBe("large");
    }
  });

  it("拡大表示がOFFでも最大サイズの値はパッチに含まれて保持される", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      mediaPreviewEnabled: false,
      mediaPreviewMaxSize: "small",
    });
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch.mediaPreviewEnabled).toBe(false);
    expect(patch.mediaPreviewMaxSize).toBe("small");
  });

  it("popupWindowBoundsModeが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of ["fixed", "restore"] as const) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        popupWindowBoundsMode: value,
      });
      expect(draft.popupWindowBoundsMode).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.popupWindowBoundsMode).toBe(value);
    }
  });

  it("未知のポップアップの位置とサイズが保存されていてもdraftではメインウィンドウに合わせるに正規化される", () => {
    for (const value of ["", "unknown", 1, null, undefined]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        popupWindowBoundsMode:
          value as unknown as GlobalSettings["popupWindowBoundsMode"],
      });
      expect(draft.popupWindowBoundsMode).toBe("fixed");
    }
  });

  it("mediaPreviewWhileInactiveが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        mediaPreviewWhileInactive: value,
      });
      expect(draft.mediaPreviewWhileInactive).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.mediaPreviewWhileInactive).toBe(value);
    }
  });

  it("古い設定でmediaPreviewWhileInactiveが無い場合はdraftでfalseになる", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      mediaPreviewWhileInactive:
        undefined as unknown as GlobalSettings["mediaPreviewWhileInactive"],
    });
    expect(draft.mediaPreviewWhileInactive).toBe(false);
  });

  it("自動更新のタイミングが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of ["jitter", "strict"] as const) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        autoReloadTiming: value,
      });
      expect(draft.autoReloadTiming).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.autoReloadTiming).toBe(value);
    }
  });

  it("未知の自動更新のタイミングが保存されていてもdraftでは揺らぎありに正規化される", () => {
    for (const value of ["", "fast", 1, null, undefined]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        autoReloadTiming:
          value as unknown as GlobalSettings["autoReloadTiming"],
      });
      expect(draft.autoReloadTiming).toBe("jitter");
    }
  });

  it.each([
    "autoReloadSkipWhenInactive",
    "autoReloadSkipWhenMinimized",
    "autoReloadSkipHiddenColumns",
    "columnSuspendEnabled",
  ] as const)("%sが設定からドラフトを経てパッチへ往復する", (key) => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        [key]: value,
      });
      expect(draft[key]).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch[key]).toBe(value);
    }
  });

  it("古い設定で自動更新の動作の設定が無い場合はdraftが既定値になる", () => {
    const legacy = {
      ...baseGlobalSettings,
      autoReloadTiming: undefined,
      autoReloadSkipWhenInactive: undefined,
      autoReloadSkipWhenMinimized: undefined,
      autoReloadSkipHiddenColumns: undefined,
    } as unknown as GlobalSettings;
    const draft = createSettingsDraft(legacy);
    expect(draft.autoReloadTiming).toBe("jitter");
    expect(draft.autoReloadSkipWhenInactive).toBe(false);
    expect(draft.autoReloadSkipWhenMinimized).toBe(true);
    expect(draft.autoReloadSkipHiddenColumns).toBe(false);
  });

  it("休止の設定が無い保存済みの設定からドラフトを作るとオフになる", () => {
    const { columnSuspendEnabled: _omitted, ...legacy } = baseGlobalSettings;
    void _omitted;
    expect(
      createSettingsDraft(legacy as GlobalSettings).columnSuspendEnabled,
    ).toBe(false);
  });

  it.each([
    { stored: 0, expected: 1 },
    { stored: 13, expected: 12 },
    { stored: -2, expected: 1 },
    { stored: 3.4, expected: 3 },
    { stored: 3.6, expected: 4 },
    { stored: 12.6, expected: 12 },
    { stored: "文字列", expected: 4 },
    { stored: null, expected: 4 },
    { stored: 8, expected: 8 },
  ])(
    "範囲外や不正な回数は補正される（保存値 $stored は $expected として扱われる）",
    ({ stored, expected }) => {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        autoReloadAccountMaxStarts: stored as unknown as number,
      });
      expect(draft.autoReloadAccountMaxStarts).toBe(expected);
      const patch = toGlobalSettingsPatch(
        { ...draft, autoReloadAccountMaxStarts: stored as unknown as number },
        { ngWords: [], repostHiddenUserIds: [] },
      );
      expect(patch.autoReloadAccountMaxStarts).toBe(expected);
    },
  );

  it("回数が無い保存済みの設定からドラフトを作ると4になる", () => {
    const { autoReloadAccountMaxStarts: _omitted, ...legacy } =
      baseGlobalSettings;
    void _omitted;
    const draft = createSettingsDraft(legacy as GlobalSettings);
    expect(draft.autoReloadAccountMaxStarts).toBe(4);
  });

  it("厳密のドラフトでも回数はパッチに含まれて保持される", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      autoReloadTiming: "strict",
      autoReloadAccountMaxStarts: 8,
    });
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch.autoReloadTiming).toBe("strict");
    expect(patch.autoReloadAccountMaxStarts).toBe(8);
  });

  it("自動更新の動作の設定はカラムの既定値のパッチに含まれない", () => {
    const draft = createSettingsDraft(baseGlobalSettings);
    const defaults = toColumnDefaults(draft);
    expect(defaults).not.toHaveProperty("autoReloadTiming");
    expect(defaults).not.toHaveProperty("autoReloadSkipWhenInactive");
    expect(defaults).not.toHaveProperty("autoReloadSkipWhenMinimized");
    expect(defaults).not.toHaveProperty("autoReloadSkipHiddenColumns");
    expect(defaults).not.toHaveProperty("autoReloadAccountMaxStarts");
  });

  it("mediaPreviewSoundが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        mediaPreviewSound: value,
      });
      expect(draft.mediaPreviewSound).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.mediaPreviewSound).toBe(value);
    }
  });

  it("古い設定でmediaPreviewSoundが無い場合はdraftでtrueになる", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      mediaPreviewSound:
        undefined as unknown as GlobalSettings["mediaPreviewSound"],
    });
    expect(draft.mediaPreviewSound).toBe(true);
  });

  it("hardwareVideoDecodeEnabledが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        hardwareVideoDecodeEnabled: value,
      });
      expect(draft.hardwareVideoDecodeEnabled).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.hardwareVideoDecodeEnabled).toBe(value);
    }
  });

  it("linuxNativeWaylandEnabledが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        linuxNativeWaylandEnabled: value,
      });
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.linuxNativeWaylandEnabled).toBe(value);
    }
  });

  it("hideGrokButtonEnabledが設定からドラフトを経てパッチへ往復する", () => {
    for (const value of [true, false]) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        hideGrokButtonEnabled: value,
      });
      expect(draft.hideGrokButtonEnabled).toBe(value);
      const patch = toGlobalSettingsPatch(draft, {
        ngWords: [],
        repostHiddenUserIds: [],
      });
      expect(patch.hideGrokButtonEnabled).toBe(value);
    }
  });

  it("hideGrokButtonEnabledが無い旧い全体設定ではドラフトがオフになる", () => {
    const legacy = {
      ...baseGlobalSettings,
      hideGrokButtonEnabled: undefined,
    } as unknown as GlobalSettings;
    expect(createSettingsDraft(legacy).hideGrokButtonEnabled).toBe(false);
  });

  it("h264DownloadPromptDismissedはパッチに含まれない", () => {
    const patch = toGlobalSettingsPatch(
      createSettingsDraft({
        ...baseGlobalSettings,
        h264DownloadPromptDismissed: true,
      }),
      { ngWords: [], repostHiddenUserIds: [] },
    );
    expect(patch).not.toHaveProperty("h264DownloadPromptDismissed");
  });

  it("uiScaleOverrideEnabledがfalseのときはuiScaleを含まない", () => {
    const draft = {
      ...createSettingsDraft(baseGlobalSettings),
      uiScale: "large" as const,
    };
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).not.toHaveProperty("uiScale");
  });

  it("uiScaleOverrideEnabledがtrueのときはdraft.uiScaleを含みcolumnScaleは含まない", () => {
    const draft = {
      ...createSettingsDraft(baseGlobalSettings),
      uiScaleOverrideEnabled: true,
      uiScale: "xLarge" as const,
    };
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).toHaveProperty("uiScale", "xLarge");
    expect(patch).not.toHaveProperty("columnScale");
  });

  it("ドラフトの初期値は保存済みのuiScaleで上書きチェックはOFFである", () => {
    const draft = createSettingsDraft({
      ...baseGlobalSettings,
      uiScale: "small",
    });
    expect(draft.uiScale).toBe("small");
    expect(draft.uiScaleOverrideEnabled).toBe(false);
  });

  it("uiScaleが無い設定からドラフトを作るとautoになる", () => {
    const { uiScale: _omitted, ...legacy } = baseGlobalSettings;
    void _omitted;
    const draft = createSettingsDraft(legacy as GlobalSettings);
    expect(draft.uiScale).toBe("auto");
  });

  it("columnScaleOverrideEnabledがfalseのときはcolumnScaleを含まない", () => {
    const draft = createSettingsDraft(baseGlobalSettings);
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).not.toHaveProperty("columnScale");
  });

  it("columnScaleOverrideEnabledがtrueのときはdraft.columnScaleを含む", () => {
    const draft = {
      ...createSettingsDraft(baseGlobalSettings),
      columnScaleOverrideEnabled: true,
      columnScale: "large" as const,
    };
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).toHaveProperty("columnScale", "large");
  });

  it("themeOverrideEnabledがfalseのときはthemeを含まない", () => {
    const draft = createSettingsDraft(baseGlobalSettings);
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).not.toHaveProperty("theme");
  });

  it("themeOverrideEnabledがtrueのときはdraft.themeを含む", () => {
    const draft = {
      ...createSettingsDraft(baseGlobalSettings),
      themeOverrideEnabled: true,
      theme: "light" as const,
    };
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch).toHaveProperty("theme", "light");
  });

  it("スワイプ領域の高さは範囲外の入力値でも有効範囲(16〜56)に丸められる", () => {
    const draft = {
      ...createSettingsDraft(baseGlobalSettings),
      mobileSwipeAreaHeight: "999",
    };
    const patch = toGlobalSettingsPatch(draft, {
      ngWords: [],
      repostHiddenUserIds: [],
    });
    expect(patch.mobileSwipeAreaHeight).toBe(56);
  });

  it("範囲外の列数は2〜6に丸められる", () => {
    const cases: Array<[number, number]> = [
      [1, 2],
      [7, 6],
      [0, 2],
      [3, 3],
    ];
    for (const [input, expected] of cases) {
      const draft = createSettingsDraft({
        ...baseGlobalSettings,
        mobileColumnCount: input,
      });
      expect(draft.mobileColumnCount).toBe(expected);
      const patch = toGlobalSettingsPatch(
        { ...draft, mobileColumnCount: input },
        { ngWords: [], repostHiddenUserIds: [] },
      );
      expect(patch.mobileColumnCount).toBe(expected);
    }
  });

  it("列数が無い旧設定からドラフトを作ると2になる", () => {
    const { mobileColumnCount: _omitted, ...legacy } = baseGlobalSettings;
    void _omitted;
    const draft = createSettingsDraft(legacy as GlobalSettings);
    expect(draft.mobileColumnCount).toBe(2);
  });
});

describe("toColumnDefaults", () => {
  it("カラムデフォルトの全12項目がパッチに含まれる", () => {
    const settings: GlobalSettings = {
      ...baseGlobalSettings,
      defaultAutoReloadEnabled: false,
      defaultAutoReloadInterval: 123,
      defaultShowCountdown: false,
      defaultHideHeaderEnabled: false,
      defaultHideTweetInputEnabled: false,
      defaultShowCustomMenu: true,
      defaultScrollPosRestoreEnabled: true,
      defaultColumnCustomCSS: ".test{}",
      smallImageEnabled: true,
      smallImageWidth: "70%",
      blurImageEnabled: true,
      blurImageAmount: "20px",
    };
    const draft = createSettingsDraft(settings);
    const patch = toColumnDefaults(draft);
    expect(patch).toEqual({
      autoReloadEnabled: false,
      autoReloadInterval: 123,
      showCountdown: false,
      hideHeaderEnabled: false,
      hideTweetInputEnabled: false,
      showCustomMenu: true,
      scrollPosRestoreEnabled: true,
      customCSS: ".test{}",
      smallImageEnabled: true,
      smallImageWidth: "70%",
      blurImageEnabled: true,
      blurImageAmount: "20px",
    });
  });
});
