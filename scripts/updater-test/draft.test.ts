import { describe, expect, it } from "vitest";
import {
  DraftFetchError,
  buildDraftReleaseJson,
  isDraftReleaseJson,
  parseLatestJson,
  pickLatestJsonAsset,
  redactSecrets,
  selectArtifacts,
  selectDraftRelease,
  verifySignature,
} from "./draft.mjs";

const SHA = (c: string) => `sha256:${c.repeat(64)}`;

type TestAsset = {
  id: number;
  name: string;
  state: string;
  digest?: string | null;
};

function asset(
  id: number,
  name: string,
  overrides: Partial<TestAsset> = {},
): TestAsset {
  return { id, name, state: "uploaded", digest: SHA("a"), ...overrides };
}

function releaseOf(
  id: number,
  overrides: Partial<{
    draft: boolean;
    created_at: string;
    published_at: string | null;
    body: string | null;
    assets: TestAsset[];
  }> = {},
) {
  return {
    id,
    name: `MultiColumnX v0.9.3-temp-${id}`,
    draft: true,
    created_at: "2026-12-01T00:00:00Z",
    published_at: null,
    body: null,
    assets: [] as TestAsset[],
    ...overrides,
  };
}

/** 下書きに揃っている全成果物（バージョン 0.9.3）。 */
function fullAssets(): TestAsset[] {
  return [
    asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
    asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
    asset(3, "MultiColumnX_0.9.3_amd64.AppImage"),
    asset(4, "MultiColumnX_0.9.3_amd64.AppImage.sig"),
    asset(5, "MultiColumnX_0.9.3_amd64.deb"),
    asset(6, "MultiColumnX_0.9.3_amd64.deb.sig"),
    asset(7, "MultiColumnX_0.9.3_universal.apk"),
    asset(8, "MultiColumnX_0.9.3_universal.apk.sha256"),
    asset(9, "latest.json"),
    asset(10, "install.sh"),
  ];
}

const BOTH_KEYS = ["windows-x86_64", "linux-x86_64"];

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DraftFetchError);
    return (err as Error).message;
  }
  throw new Error("例外が発生しませんでした");
}

describe("下書きの取得（対象の選択）", () => {
  it("下書きが複数あるとき作成日時が最も新しい下書きを対象に選ぶ", () => {
    const releases = [
      releaseOf(11, { created_at: "2026-12-01T00:00:00Z" }),
      releaseOf(12, { created_at: "2026-12-10T00:00:00Z" }),
      releaseOf(13, { draft: false, created_at: "2026-12-11T00:00:00Z" }),
    ];

    const selected = selectDraftRelease(releases, {});

    expect(selected.id).toBe(12);
  });

  it("リリース ID を指定したとき指定された下書きを対象にする", () => {
    const releases = [
      releaseOf(11, { created_at: "2026-12-01T00:00:00Z" }),
      releaseOf(12, { created_at: "2026-12-10T00:00:00Z" }),
    ];

    const selected = selectDraftRelease(releases, { releaseId: 11 });

    expect(selected.id).toBe(11);
  });

  it("指定した ID のリリースが存在しないとき見つからない旨を表示して失敗する", () => {
    const releases = [releaseOf(11)];

    const message = messageOf(() =>
      selectDraftRelease(releases, { releaseId: 999 }),
    );

    expect(message).toContain("999");
    expect(message).toContain("見つかりません");
  });

  it("指定した ID が公開済みのリリースを指しているとき下書きでない旨を表示して失敗する", () => {
    const releases = [releaseOf(11), releaseOf(20, { draft: false })];

    const message = messageOf(() =>
      selectDraftRelease(releases, { releaseId: 20 }),
    );

    expect(message).toContain("20");
    expect(message).toContain("下書きではありません");
  });

  it("下書きが 1 件も無いとき認証と権限の確認を案内して失敗する", () => {
    const releases = [releaseOf(20, { draft: false })];

    const message = messageOf(() => selectDraftRelease(releases, {}));

    expect(message).toContain("gh auth login");
    expect(message).toContain("書き込み権限");
  });

  it("対象の下書きに更新情報ファイルが無いとき他の下書きへ切り替えず ID の指定を案内して失敗する", () => {
    const newest = releaseOf(12, {
      created_at: "2026-12-10T00:00:00Z",
      assets: [asset(1, "MultiColumnX_0.9.3_x64-setup.exe")],
    });
    const older = releaseOf(11, {
      created_at: "2026-12-01T00:00:00Z",
      assets: [asset(2, "latest.json")],
    });

    const selected = selectDraftRelease([older, newest], {});
    const message = messageOf(() => pickLatestJsonAsset(selected.assets));

    expect(selected.id).toBe(12);
    expect(message).toContain("latest.json");
    expect(message).toContain("--release-id");
  });
});

describe("下書きの取得（成果物の選別）", () => {
  it("更新に必要な成果物だけを取得対象にする", () => {
    const assets = fullAssets();

    const picked = selectArtifacts({
      assets,
      version: "0.9.3",
      platformKeys: BOTH_KEYS,
    });
    const latest = pickLatestJsonAsset(assets);

    expect(picked.windows?.installer.name).toBe(
      "MultiColumnX_0.9.3_x64-setup.exe",
    );
    expect(picked.windows?.sig.name).toBe(
      "MultiColumnX_0.9.3_x64-setup.exe.sig",
    );
    expect(picked.linux?.installer.name).toBe(
      "MultiColumnX_0.9.3_amd64.AppImage",
    );
    expect(picked.linux?.sig.name).toBe(
      "MultiColumnX_0.9.3_amd64.AppImage.sig",
    );
    expect(picked.apk?.name).toBe("MultiColumnX_0.9.3_universal.apk");
    expect(latest.name).toBe("latest.json");
    const adopted = [
      picked.windows?.installer.name,
      picked.windows?.sig.name,
      picked.linux?.installer.name,
      picked.linux?.sig.name,
      picked.apk?.name,
      latest.name,
    ];
    expect(adopted.some((n) => n?.endsWith(".deb"))).toBe(false);
    expect(adopted.some((n) => n?.endsWith(".deb.sig"))).toBe(false);
    expect(adopted).not.toContain("install.sh");
    expect(adopted).not.toContain("MultiColumnX_0.9.3_universal.apk.sha256");
  });

  it("成果物の名前に更新情報ファイルのバージョンと異なるバージョンを含むものは採用しない", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.2_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.2_x64-setup.exe.sig"),
      asset(3, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(4, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
    ];

    const picked = selectArtifacts({
      assets,
      version: "0.9.3",
      platformKeys: ["windows-x86_64"],
    });

    expect(picked.windows?.installer.name).toBe(
      "MultiColumnX_0.9.3_x64-setup.exe",
    );
  });

  it("成果物の名前に更新情報ファイルのバージョンと異なるバージョンしか無いときは採用できず失敗する", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.2_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.2_x64-setup.exe.sig"),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("Windows");
    expect(message).toContain("windows-x86_64");
  });

  it.each([["10.9.3"], ["0.9.30"]])(
    "成果物のバージョン部分が更新情報ファイルのバージョンと完全に一致しないものは採用しない（%s）",
    (wrongVersion) => {
      const assets = [
        asset(1, `MultiColumnX_${wrongVersion}_x64-setup.exe`),
        asset(2, `MultiColumnX_${wrongVersion}_x64-setup.exe.sig`),
        asset(3, `MultiColumnX_${wrongVersion}_universal.apk`),
      ];

      const message = messageOf(() =>
        selectArtifacts({
          assets,
          version: "0.9.3",
          platformKeys: ["windows-x86_64"],
        }),
      );

      expect(message).toContain("windows-x86_64");
    },
  );

  it.each([["10.9.3"], ["0.9.30"]])(
    "APK のバージョン部分が完全に一致しないものは採用しない（%s）",
    (wrongVersion) => {
      const assets = [
        asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
        asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
        asset(3, `MultiColumnX_${wrongVersion}_universal.apk`),
      ];

      const picked = selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      });

      expect(picked.apk).toBeUndefined();
    },
  );

  it("下書きに含まれるプラットフォームの成果物だけが配信対象になる", () => {
    const release = releaseOf(12);
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
      asset(3, "MultiColumnX_0.9.3_amd64.AppImage"),
      asset(4, "MultiColumnX_0.9.3_amd64.AppImage.sig"),
    ];
    const latest = parseLatestJson(
      JSON.stringify({
        version: "0.9.3",
        platforms: { "windows-x86_64": { signature: "SIG", url: "x" } },
      }),
    );

    const picked = selectArtifacts({
      assets,
      version: latest.version,
      platformKeys: Object.keys(latest.platforms),
    });
    const releaseJson = buildDraftReleaseJson({
      release,
      latest,
      windows: picked.windows
        ? {
            file: picked.windows.installer.name,
            sig: picked.windows.sig.name,
          }
        : undefined,
    });

    expect(picked.linux).toBeUndefined();
    expect(releaseJson.windows).toEqual({
      file: "MultiColumnX_0.9.3_x64-setup.exe",
      sig: "MultiColumnX_0.9.3_x64-setup.exe.sig",
    });
    expect(releaseJson).not.toHaveProperty("linux");
    expect(releaseJson).not.toHaveProperty("apk");
  });

  it("latest.json の url は保持しない", () => {
    const latest = parseLatestJson(
      JSON.stringify({
        version: "0.9.3",
        platforms: {
          "windows-x86_64": { signature: "SIG", url: "https://example.com/x" },
        },
      }),
    );

    expect(latest.platforms).toEqual({
      "windows-x86_64": { signature: "SIG" },
    });
  });
});

describe("成果物の検証に失敗したとき取得を失敗として終了する", () => {
  it("更新情報ファイルが JSON として読めない", () => {
    const message = messageOf(() => parseLatestJson("{not json"));

    expect(message).toContain("latest.json");
    expect(message).toContain("JSON");
  });

  it.each([
    ["version が無い", JSON.stringify({ platforms: {} })],
    ["version が空文字", JSON.stringify({ version: "", platforms: {} })],
    ["version が文字列でない", JSON.stringify({ version: 1, platforms: {} })],
  ])("更新情報ファイルに version が無い（%s）", (_label, text) => {
    const message = messageOf(() => parseLatestJson(text));

    expect(message).toContain("latest.json");
    expect(message).toContain("version");
  });

  it("ハッシュ値が GitHub から得られない成果物", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe", { digest: null }),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("MultiColumnX_0.9.3_x64-setup.exe");
    expect(message).toContain("ハッシュ値");
  });

  it("ハッシュ値が欠落している署名ファイル", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig", { digest: undefined }),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("MultiColumnX_0.9.3_x64-setup.exe.sig");
  });

  it("ハッシュ値が sha256 形式でない成果物", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
      asset(3, "MultiColumnX_0.9.3_universal.apk", {
        digest: `sha1:${"a".repeat(40)}`,
      }),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("MultiColumnX_0.9.3_universal.apk");
    expect(message).toContain("ハッシュ値");
  });

  it("更新情報ファイルのハッシュ値が得られない", () => {
    const message = messageOf(() =>
      pickLatestJsonAsset([asset(9, "latest.json", { digest: null })]),
    );

    expect(message).toContain("latest.json");
    expect(message).toContain("ハッシュ値");
  });

  it("署名ファイルが無い Windows のインストーラ", () => {
    const assets = [asset(1, "MultiColumnX_0.9.3_x64-setup.exe")];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("Windows");
    expect(message).toContain("MultiColumnX_0.9.3_x64-setup.exe.sig");
  });

  it("署名ファイルが無い Linux の AppImage", () => {
    const assets = [asset(3, "MultiColumnX_0.9.3_amd64.AppImage")];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["linux-x86_64"],
      }),
    );

    expect(message).toContain("Linux");
    expect(message).toContain("MultiColumnX_0.9.3_amd64.AppImage.sig");
  });

  it("内容が更新情報ファイルの署名と一致しない署名ファイル", () => {
    const message = messageOf(() =>
      verifySignature({
        platformKey: "windows-x86_64",
        sigText: "SIG-A\n",
        latestSignature: "SIG-B",
      }),
    );

    expect(message).toContain("windows-x86_64");
    expect(message).toContain("一致しません");
  });

  it("署名ファイルの内容が更新情報ファイルの署名と前後の空白を除いて同じなら検証を通る", () => {
    expect(() =>
      verifySignature({
        platformKey: "windows-x86_64",
        sigText: "SIG-A\r\n",
        latestSignature: " SIG-A",
      }),
    ).not.toThrow();
  });

  it.each([
    ["windows-x86_64", "Windows"],
    ["linux-x86_64", "Linux"],
  ])(
    "更新情報ファイルに項目があるが成果物が下書きに無いプラットフォーム（%s）",
    (platformKey, label) => {
      const message = messageOf(() =>
        selectArtifacts({
          assets: [asset(9, "latest.json")],
          version: "0.9.3",
          platformKeys: [platformKey],
        }),
      );

      expect(message).toContain(label);
      expect(message).toContain(platformKey);
    },
  );

  it("同じプラットフォームの採用できる成果物が 2 つある", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
      asset(3, "MultiColumnX-copy_0.9.3_x64-setup.exe"),
      asset(4, "MultiColumnX-copy_0.9.3_x64-setup.exe.sig"),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("Windows");
    expect(message).toContain("MultiColumnX_0.9.3_x64-setup.exe");
    expect(message).toContain("MultiColumnX-copy_0.9.3_x64-setup.exe");
  });

  it("同じバージョンの APK が 2 つある", () => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_universal.apk"),
      asset(2, "Other_0.9.3_universal.apk"),
    ];

    const message = messageOf(() =>
      selectArtifacts({ assets, version: "0.9.3", platformKeys: [] }),
    );

    expect(message).toContain("APK");
    expect(message).toContain("MultiColumnX_0.9.3_universal.apk");
    expect(message).toContain("Other_0.9.3_universal.apk");
  });

  it.each([
    ["インストーラ", "MultiColumnX_0.9.3_x64-setup.exe"],
    ["署名ファイル", "MultiColumnX_0.9.3_x64-setup.exe.sig"],
  ])("アップロードが完了していない成果物（%s）", (_label, pendingName) => {
    const assets = [
      asset(1, "MultiColumnX_0.9.3_x64-setup.exe"),
      asset(2, "MultiColumnX_0.9.3_x64-setup.exe.sig"),
    ].map((a) => (a.name === pendingName ? { ...a, state: "starter" } : a));

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain(pendingName);
    expect(message).toContain("アップロードが完了していません");
  });

  it("アップロードが完了していない更新情報ファイル", () => {
    const message = messageOf(() =>
      pickLatestJsonAsset([asset(9, "latest.json", { state: "open" })]),
    );

    expect(message).toContain("latest.json");
    expect(message).toContain("アップロードが完了していません");
  });

  it("安全でない名前の成果物は候補から除外される", () => {
    const assets = [
      asset(1, "evil name_0.9.3_x64-setup.exe"),
      asset(2, "evil name_0.9.3_x64-setup.exe.sig"),
    ];

    const message = messageOf(() =>
      selectArtifacts({
        assets,
        version: "0.9.3",
        platformKeys: ["windows-x86_64"],
      }),
    );

    expect(message).toContain("windows-x86_64");
  });

  it("採用できる成果物が 1 つも無いとき配信対象が空のまま成功とせず失敗する", () => {
    const assets = [
      asset(5, "MultiColumnX_0.9.3_amd64.deb"),
      asset(6, "MultiColumnX_0.9.3_amd64.deb.sig"),
      asset(9, "latest.json"),
    ];

    const message = messageOf(() =>
      selectArtifacts({ assets, version: "0.9.3", platformKeys: [] }),
    );

    expect(message).toContain("成果物がありません");
  });
});

describe("下書きの配信情報の作成", () => {
  const latest = parseLatestJson(
    JSON.stringify({ version: "0.9.3", notes: "更新情報のノート" }),
  );

  it("下書きリリースの本文と更新情報ファイルのリリースノートの両方があるとき本文を使う", () => {
    const release = releaseOf(12, { body: "リリース本文" });

    const json = buildDraftReleaseJson({ release, latest });

    expect(json.notes).toBe("リリース本文");
  });

  it.each([
    ["空文字", ""],
    ["空白のみ", "  \n "],
    ["null", null],
  ])(
    "下書きリリースの本文が空のとき更新情報ファイルのリリースノートを使う（%s）",
    (_label, body) => {
      const release = releaseOf(12, { body });

      const json = buildDraftReleaseJson({ release, latest });

      expect(json.notes).toBe("更新情報のノート");
    },
  );

  it("下書き由来であることと下書きの ID とバージョンが含まれる", () => {
    const json = buildDraftReleaseJson({ release: releaseOf(12), latest });

    expect(json.source).toBe("draft");
    expect(json.draftId).toBe(12);
    expect(json.version).toBe("0.9.3");
  });
});

describe("下書きの配信情報の公開日時の優先順", () => {
  const baseLatest = { version: "0.9.3", notes: "", platforms: {} };

  it("更新情報ファイルに公開日時が無いとき下書きの公開日時を使う", () => {
    const release = releaseOf(12, {
      created_at: "2026-12-01T00:00:00Z",
      published_at: "2026-12-05T00:00:00Z",
    });

    const json = buildDraftReleaseJson({
      release,
      latest: { ...baseLatest, pubDate: undefined },
    });

    expect(json.pubDate).toBe("2026-12-05T00:00:00Z");
  });
});

describe("下書きの配信情報の公開日時（更新情報ファイル優先）", () => {
  it("更新情報ファイルに公開日時があるとき下書きの日時より優先して使う", () => {
    const release = releaseOf(12, {
      created_at: "2026-12-01T00:00:00Z",
      published_at: "2026-12-05T00:00:00Z",
    });

    const json = buildDraftReleaseJson({
      release,
      latest: {
        version: "0.9.3",
        notes: "",
        platforms: {},
        pubDate: "2026-12-09T00:00:00Z",
      },
    });

    expect(json.pubDate).toBe("2026-12-09T00:00:00Z");
  });
});

describe("下書きの配信情報の公開日時（下書きの公開日時が無いとき）", () => {
  it("更新情報ファイルにも下書きの公開日時にも無いとき下書きの作成日時を使う", () => {
    const release = releaseOf(12, {
      created_at: "2026-12-01T00:00:00Z",
      published_at: null,
    });

    const json = buildDraftReleaseJson({
      release,
      latest: {
        version: "0.9.3",
        notes: "",
        platforms: {},
        pubDate: undefined,
      },
    });

    expect(json.pubDate).toBe("2026-12-01T00:00:00Z");
  });
});

describe("redactSecrets", () => {
  const TOKEN = "ghp_dummyTOKENvalue1234567890";

  it("環境変数のトークンの値を *** に置換する", () => {
    const text = `HTTP 401: token ${TOKEN} is invalid (${TOKEN})`;

    const result = redactSecrets(text, { GH_TOKEN: TOKEN });

    expect(result).not.toContain(TOKEN);
    expect(result).toBe("HTTP 401: token *** is invalid (***)");
  });

  it("GH_TOKEN・GITHUB_TOKEN・GH_ENTERPRISE_TOKEN のすべてを置換する", () => {
    const result = redactSecrets("a-AAA b-BBB c-CCC", {
      GH_TOKEN: "AAA",
      GITHUB_TOKEN: "BBB",
      GH_ENTERPRISE_TOKEN: "CCC",
    });

    expect(result).toBe("a-*** b-*** c-***");
  });

  it("空文字や未設定のトークンは無視して文字列をそのまま返す", () => {
    const text = "認証に失敗しました";

    const result = redactSecrets(text, {
      GH_TOKEN: "",
      GITHUB_TOKEN: undefined,
    });

    expect(result).toBe(text);
  });
});

describe("isDraftReleaseJson", () => {
  it.each([
    [{ source: "draft", draftId: 1 }, true],
    [{ version: "0.9.3" }, false],
    [{ source: "other" }, false],
    [null, false],
  ])("source が draft のときだけ true になる（%j）", (json, expected) => {
    expect(isDraftReleaseJson(json)).toBe(expected);
  });
});
