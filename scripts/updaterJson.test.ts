import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./updater-test/constants.mjs";
import {
  publicDownloadPrefix,
  rewriteReleaseUpdaterJson,
  rewriteUpdaterJson,
} from "./updaterJson.mjs";

const REPO = { owner: "natsuyasai", repo: "multi-column-x" };

const API_ASSET_PREFIX =
  "https://api.github.com/repos/natsuyasai/multi-column-x/releases/assets/";

/** v0.9.3 の実アセット */
const ASSETS = [
  { id: 824639821, name: "MultiColumnX_0.9.3_x64-setup.exe" },
  { id: 824639844, name: "MultiColumnX_0.9.3_x64-setup.exe.sig" },
  { id: 824672168, name: "MultiColumnX_0.9.3_amd64.AppImage" },
  { id: 824672103, name: "MultiColumnX_0.9.3_amd64.deb" },
  { id: 824672343, name: "latest.json" },
];

type UpdaterJson = {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
};

/** 公開中の v0.9.3 の latest.json（url は releases/latest/download 形式） */
const publishedJson = (): UpdaterJson =>
  JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, "scripts", "fixtures", "latest-v0.9.3.json"),
      "utf8",
    ),
  );

/** tauri-action v1 が作る形式（url が api.github.com のアセット URL） */
const v1Json = (): UpdaterJson => {
  const json = publishedJson();
  for (const entry of Object.values(json.platforms)) {
    const name = decodeURIComponent(entry.url.split("/").pop() ?? "");
    const asset = ASSETS.find((a) => a.name === name);
    entry.url = `${API_ASSET_PREFIX}${asset?.id}`;
  }
  return json;
};

describe("publicDownloadPrefix", () => {
  it("公開ダウンロード先は releases/latest/download になる", () => {
    expect(publicDownloadPrefix(REPO)).toBe(
      "https://github.com/natsuyasai/multi-column-x/releases/latest/download/",
    );
  });
});

describe("rewriteUpdaterJson", () => {
  it("v1 形式の latest.json は公開中の v0.9.3 と同じ内容になる", () => {
    expect(rewriteUpdaterJson(v1Json(), ASSETS, REPO)).toEqual(publishedJson());
  });

  it("ファイル名は URL エンコードして埋め込む", () => {
    const input = v1Json();
    input.platforms["linux-x86_64-deb"].url = `${API_ASSET_PREFIX}1`;
    const assets = [...ASSETS, { id: 1, name: "Multi Column X#1.deb" }];

    const result = rewriteUpdaterJson(input, assets, REPO);

    expect(result.platforms["linux-x86_64-deb"].url).toBe(
      `${publicDownloadPrefix(REPO)}Multi%20Column%20X%231.deb`,
    );
  });

  it("書き換え済みの latest.json はそのまま返す（再実行に対応）", () => {
    expect(rewriteUpdaterJson(publishedJson(), ASSETS, REPO)).toEqual(
      publishedJson(),
    );
  });

  it("必須以外の追加プラットフォームも同じ規則で書き換える", () => {
    const input = v1Json();
    input.platforms["darwin-aarch64"] = {
      signature: "sig",
      url: `${API_ASSET_PREFIX}1`,
    };
    const assets = [...ASSETS, { id: 1, name: "MultiColumnX.app.tar.gz" }];

    const result = rewriteUpdaterJson(input, assets, REPO);

    expect(result.platforms["darwin-aarch64"]).toEqual({
      signature: "sig",
      url: `${publicDownloadPrefix(REPO)}MultiColumnX.app.tar.gz`,
    });
  });

  it("入力の latest.json は変更しない", () => {
    const input = v1Json();

    rewriteUpdaterJson(input, ASSETS, REPO);

    expect(input).toEqual(v1Json());
  });

  it("バージョン以外の追加フィールドとキー順を保持する", () => {
    const input = v1Json() as UpdaterJson & { extra?: string };
    input.extra = "top";
    Object.assign(input.platforms["windows-x86_64"], { extra: "entry" });

    const result = rewriteUpdaterJson(input, ASSETS, REPO);

    expect(result.extra).toBe("top");
    expect(result.platforms["windows-x86_64"]).toHaveProperty("extra", "entry");
    expect(Object.keys(result)).toEqual(Object.keys(input));
    expect(Object.keys(result.platforms)).toEqual(Object.keys(input.platforms));
    expect(Object.keys(result.platforms["windows-x86_64"])).toEqual(
      Object.keys(input.platforms["windows-x86_64"]),
    );
  });

  it.each([
    ["latest.json 自体が null", null],
    ["latest.json 自体が文字列", "latest"],
    ["platforms が欠落", { version: "0.9.3" }],
    ["platforms が null", { platforms: null }],
    ["platforms が配列", { platforms: [] }],
    ["platforms が文字列", { platforms: "windows" }],
  ])("%s ならエラーにする", (_label, input) => {
    expect(() => rewriteUpdaterJson(input, ASSETS, REPO)).toThrow(
      "latest.json has no platforms object",
    );
  });

  it("platforms が空ならエラーにする", () => {
    expect(() => rewriteUpdaterJson({ platforms: {} }, ASSETS, REPO)).toThrow(
      "latest.json platforms is empty",
    );
  });

  it.each([
    "windows-x86_64",
    "windows-x86_64-nsis",
    "linux-x86_64",
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
  ])(
    "必須プラットフォーム %s が欠けていればキー名を示してエラーにする",
    (key) => {
      const input = v1Json();
      delete input.platforms[key];

      expect(() => rewriteUpdaterJson(input, ASSETS, REPO)).toThrow(
        new RegExp(`latest\\.json is missing required platform: ${key}$`),
      );
    },
  );

  /** 1 エントリだけを差し替えた v1 形式の入力 */
  const v1JsonWithEntry = (key: string, entry: unknown) => {
    const input = v1Json();
    return { ...input, platforms: { ...input.platforms, [key]: entry } };
  };

  const VALID_URL = `${API_ASSET_PREFIX}824672103`;

  it.each([
    ["エントリが null", null],
    ["signature が欠落", { url: VALID_URL }],
    ["signature が空文字", { signature: "", url: VALID_URL }],
    ["signature が数値", { signature: 1, url: VALID_URL }],
  ])("%s ならキー名を示してエラーにする", (_label, entry) => {
    const input = v1JsonWithEntry("linux-x86_64-deb", entry);

    expect(() => rewriteUpdaterJson(input, ASSETS, REPO)).toThrow(
      "latest.json platform linux-x86_64-deb has no signature",
    );
  });

  it.each([
    ["url が欠落", { signature: "sig" }],
    ["url が null", { signature: "sig", url: null }],
    ["url が数値", { signature: "sig", url: 824672103 }],
  ])("%s ならキー名を示してエラーにする", (_label, entry) => {
    const input = v1JsonWithEntry("linux-x86_64-deb", entry);

    expect(() => rewriteUpdaterJson(input, ASSETS, REPO)).toThrow(
      "latest.json platform linux-x86_64-deb has no url",
    );
  });

  /** linux-x86_64-deb の url を差し替えると、キー名と url を示すエラーになることを確かめる */
  const expectUnexpectedUrl = (url: string) => {
    const input = v1JsonWithEntry("linux-x86_64-deb", {
      signature: "sig",
      url,
    });

    expect(() => rewriteUpdaterJson(input, ASSETS, REPO)).toThrow(
      `latest.json platform linux-x86_64-deb has an unexpected url: ${url}`,
    );
  };

  it("アセット一覧に無い id の url はエラーにする", () => {
    expectUnexpectedUrl(`${API_ASSET_PREFIX}999`);
  });

  it.each([
    "https://api.github.com/repos/someone/multi-column-x/releases/assets/824672103",
    "https://api.github.com/repos/natsuyasai/other/releases/assets/824672103",
    "https://example.com/repos/natsuyasai/multi-column-x/releases/assets/824672103",
    "http://api.github.com/repos/natsuyasai/multi-column-x/releases/assets/824672103",
  ])("別のリポジトリや別のホストのアセット url はエラーにする: %s", (url) => {
    expectUnexpectedUrl(url);
  });

  it.each([
    "",
    "abc",
    // 824672103 の 16 進表記（Number() では同じ id に解釈される）
    "0x31277f67",
    "824672103/",
    "extra/824672103",
    "824672103?download=1",
    "824672103.0",
  ])("アセット url の id が数字のみでなければエラーにする: '%s'", (id) => {
    expectUnexpectedUrl(`${API_ASSET_PREFIX}${id}`);
  });

  it.each([
    "https://github.com/natsuyasai/multi-column-x/releases/latest/download/missing.deb",
    "https://github.com/natsuyasai/multi-column-x/releases/download/v0.9.3/MultiColumnX_0.9.3_amd64.deb",
    "https://github.com/someone/multi-column-x/releases/latest/download/MultiColumnX_0.9.3_amd64.deb",
    "https://github.com/natsuyasai/multi-column-x/releases/latest/download/MultiColumnX_0.9.3_amd64.deb?x=1",
    "",
  ])("想定していない形式の url はエラーにする: '%s'", (url) => {
    expectUnexpectedUrl(url);
  });
});

const RELEASE_ID = 12345;
const LATEST_JSON_ASSET_ID = 824672343;

type Call = { method: string; args: Record<string, unknown> };

/** 呼び出しを順に記録する偽の github オブジェクト（actions/github-script の github） */
const fakeGithub = (
  downloaded: unknown,
  {
    assets = ASSETS,
    releaseBody = "",
  }: { assets?: typeof ASSETS; releaseBody?: string | null } = {},
) => {
  const calls: Call[] = [];
  const record =
    (method: string, data: unknown = {}) =>
    async (args: Record<string, unknown>) => {
      calls.push({ method, args });
      return { data };
    };
  const github = {
    rest: {
      repos: {
        getRelease: record("getRelease", { body: releaseBody }),
        listReleaseAssets: record("listReleaseAssets", assets),
        deleteReleaseAsset: record("deleteReleaseAsset"),
        uploadReleaseAsset: record("uploadReleaseAsset"),
      },
    },
    request: (route: string, args: Record<string, unknown>) =>
      record(route, downloaded)(args),
  };
  return {
    github,
    calls,
    methods: () => calls.map((call) => call.method),
    argsOf: (method: string) =>
      calls.find((call) => call.method === method)?.args,
  };
};

const RELEASE_BODY = "### 新機能\n- 更新内容を表示する";

const DOWNLOAD_ROUTE = "GET /repos/{owner}/{repo}/releases/assets/{asset_id}";

const run = (github: unknown) =>
  rewriteReleaseUpdaterJson({ github, ...REPO, releaseId: RELEASE_ID });

/** アップロードされた latest.json の本文 */
const uploadedBody = (fake: ReturnType<typeof fakeGithub>) =>
  String(fake.argsOf("uploadReleaseAsset")?.data);

describe("rewriteReleaseUpdaterJson", () => {
  it("latest.json の url を書き換えて削除してから上げ直す", async () => {
    const fake = fakeGithub(v1Json());

    const result = await run(fake.github);

    expect(result).toEqual(publishedJson());
    expect(fake.methods()).toEqual([
      "listReleaseAssets",
      DOWNLOAD_ROUTE,
      "getRelease",
      "deleteReleaseAsset",
      "uploadReleaseAsset",
    ]);
    expect(fake.argsOf("listReleaseAssets")).toEqual({
      ...REPO,
      release_id: RELEASE_ID,
      per_page: 100,
    });
    expect(fake.argsOf(DOWNLOAD_ROUTE)).toMatchObject({
      ...REPO,
      asset_id: LATEST_JSON_ASSET_ID,
    });
    expect(fake.argsOf("deleteReleaseAsset")).toEqual({
      ...REPO,
      asset_id: LATEST_JSON_ASSET_ID,
    });
    expect(fake.argsOf("uploadReleaseAsset")).toMatchObject({
      ...REPO,
      release_id: RELEASE_ID,
      name: "latest.json",
    });
    expect(uploadedBody(fake)).toBe(JSON.stringify(publishedJson(), null, 2));
  });

  it("content-type を application/octet-stream にしてバイト数を指定して上げ直す", async () => {
    const fake = fakeGithub(v1Json(), { releaseBody: RELEASE_BODY });

    await run(fake.github);

    const upload = fake.argsOf("uploadReleaseAsset");
    expect(Buffer.isBuffer(upload?.data)).toBe(true);
    expect(upload?.headers).toEqual({
      "content-type": "application/octet-stream",
      "content-length": Buffer.byteLength(uploadedBody(fake), "utf8"),
    });
  });

  it("latest.json の中身は accept を application/octet-stream にして取得する", async () => {
    const fake = fakeGithub(v1Json());

    await run(fake.github);

    expect(fake.argsOf(DOWNLOAD_ROUTE)?.headers).toEqual({
      accept: "application/octet-stream",
    });
  });

  it("応答が文字列でも書き換えて上げ直す", async () => {
    const fake = fakeGithub(JSON.stringify(v1Json()));

    await run(fake.github);

    expect(uploadedBody(fake)).toBe(JSON.stringify(publishedJson(), null, 2));
  });

  it("応答が ArrayBuffer でも書き換えて上げ直す", async () => {
    const fake = fakeGithub(
      new TextEncoder().encode(JSON.stringify(v1Json())).buffer,
    );

    await run(fake.github);

    expect(uploadedBody(fake)).toBe(JSON.stringify(publishedJson(), null, 2));
  });

  it("リリースに latest.json が無ければエラーにして何も変更しない", async () => {
    const fake = fakeGithub(v1Json(), {
      assets: ASSETS.filter((a) => a.name !== "latest.json"),
    });

    await expect(run(fake.github)).rejects.toThrow(
      "release has no latest.json asset",
    );
    expect(fake.methods()).toEqual(["listReleaseAssets"]);
  });

  it("書き換えに失敗したら削除もアップロードもしない", async () => {
    const input = v1Json();
    delete input.platforms["linux-x86_64-deb"];
    const fake = fakeGithub(input);

    await expect(run(fake.github)).rejects.toThrow(
      "latest.json is missing required platform: linux-x86_64-deb",
    );
    expect(fake.methods()).toEqual(["listReleaseAssets", DOWNLOAD_ROUTE]);
  });

  it("リリース本文を notes に入れて上げ直す", async () => {
    const fake = fakeGithub(v1Json(), { releaseBody: RELEASE_BODY });

    const result = await run(fake.github);

    expect(result).toEqual({ ...publishedJson(), notes: RELEASE_BODY });
    expect(JSON.parse(uploadedBody(fake))).toEqual(result);
    expect(fake.argsOf("getRelease")).toEqual({
      ...REPO,
      release_id: RELEASE_ID,
    });
  });

  it("リリース本文が無ければ notes は空になる", async () => {
    const fake = fakeGithub(v1Json(), { releaseBody: null });

    expect((await run(fake.github)).notes).toBe("");
  });

  it("url が書き換え済みでも本文が変わっていれば notes を入れ直す", async () => {
    const fake = fakeGithub(
      { ...publishedJson(), notes: "手直し前" },
      { releaseBody: RELEASE_BODY },
    );

    await run(fake.github);

    expect(JSON.parse(uploadedBody(fake))).toEqual({
      ...publishedJson(),
      notes: RELEASE_BODY,
    });
  });

  it("リリース本文を取得できなければ削除もアップロードもしない", async () => {
    const fake = fakeGithub(v1Json());
    fake.github.rest.repos.getRelease = async () => {
      throw new Error("getRelease failed");
    };

    await expect(run(fake.github)).rejects.toThrow("getRelease failed");
    expect(fake.methods()).toEqual(["listReleaseAssets", DOWNLOAD_ROUTE]);
  });

  it("url も notes も反映済み（再実行）なら何も変更せず内容を返す", async () => {
    const published = { ...publishedJson(), notes: RELEASE_BODY };
    const fake = fakeGithub(published, { releaseBody: RELEASE_BODY });

    const result = await run(fake.github);

    expect(result).toEqual(published);
    expect(fake.methods()).toEqual([
      "listReleaseAssets",
      DOWNLOAD_ROUTE,
      "getRelease",
    ]);
  });
});
