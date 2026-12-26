import { describe, expect, it } from "vitest";
import { jobBlock, readWorkflow } from "./workflowContract";

const ciJob = (jobName: string): string => jobBlock("ci.yml", jobName);

/** トップレベルのキー（`on:` や `concurrency:`）配下の字下げされた行 */
const topLevelBlock = (key: string): string => {
  const match = readWorkflow("ci.yml").match(
    new RegExp(`^${key}:\\n((?:[ \\t].*\\n|\\n)*)`, "m"),
  );
  return match ? match[1] : "";
};

/** ジョブ直下の `if:` の式。無ければ undefined（＝常に動く） */
const jobCondition = (jobName: string): string | undefined =>
  ciJob(jobName).match(/^    if: (.*)$/m)?.[1];

describe("CI は main と develop への push でキャッシュを作る", () => {
  it("push で動くブランチは main と develop", () => {
    const branches = topLevelBlock("on").match(
      /^  push:\n    branches: \[([^\]]*)\]$/m,
    )?.[1];

    expect(branches?.split(",").map((name) => name.trim())).toEqual([
      "main",
      "develop",
    ]);
  });

  it.each(["rust", "rust-windows", "rust-android"])(
    "%s ジョブは main と develop の実行でキャッシュを保存する",
    (jobName) => {
      const saveIf = ciJob(jobName).match(/^\s+save-if: (.*)$/m)?.[1];

      expect(saveIf).toContain("github.ref == 'refs/heads/main'");
      expect(saveIf).toContain("github.ref == 'refs/heads/develop'");
    },
  );

  it("android ジョブは release.yml と衝突する Rust のキャッシュを持たない", () => {
    const job = ciJob("android");

    expect(job).toContain("cargo metadata");
    expect(job).not.toContain("uses: Swatinem/rust-cache");
  });

  it.each(["frontend-static", "frontend-unit"])(
    "キャッシュに関係ない %s ジョブは push では省く",
    (jobName) => {
      expect(jobCondition(jobName)).toBe("github.event_name != 'push'");
    },
  );

  it.each([
    "frontend-story",
    "rust",
    "rust-windows",
    "rust-android",
    "android",
  ])("キャッシュを作る %s ジョブは push でも動く", (jobName) => {
    expect(ciJob(jobName)).not.toBe("");
    expect(jobCondition(jobName)).toBeUndefined();
  });
});

describe("CI は同じ PR の古い実行だけを中止する", () => {
  it("中止するのは pull_request の実行だけ", () => {
    expect(topLevelBlock("concurrency")).toMatch(
      /^  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m,
    );
  });

  it("グループは PR 番号ごとで、PR 以外は実行ごとに分かれる", () => {
    expect(topLevelBlock("concurrency")).toMatch(
      /^  group: ci-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}$/m,
    );
  });
});

describe("frontend のジョブ分割で検査が抜けない", () => {
  it.each([
    ["frontend-static", "pnpm exec prettier --check ."],
    ["frontend-static", "pnpm lint"],
    ["frontend-static", "pnpm lint:unused"],
    ["frontend-static", "pnpm typecheck"],
    ["frontend-static", "pnpm build"],
    ["frontend-static", "pnpm docs:build"],
    ["frontend-static", "./scripts/bump-version.test.sh"],
    ["frontend-static", "./scripts/install.test.sh"],
    ["frontend-static", "./scripts/strip-appimage-wayland-libs.test.sh"],
    ["frontend-unit", "pnpm build:inject"],
    ["frontend-unit", "pnpm test"],
    ["frontend-story", "pnpm build:inject"],
    ["frontend-story", "pnpm test:story"],
  ])("%s ジョブは %s を実行する", (jobName, command) => {
    const commands = [...ciJob(jobName).matchAll(/^\s+- run: (.*)$/gm)].map(
      (match) => match[1],
    );

    expect(commands).toContain(command);
  });
});

describe("CI は Windows 限定の Rust コードを検証する", () => {
  it("rust-windows ジョブは Windows で動く", () => {
    expect(ciJob("rust-windows")).toContain("runs-on: windows-latest");
  });

  it.each([
    "pnpm build:inject",
    "cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings",
    "cargo test --manifest-path src-tauri/Cargo.toml",
  ])("rust-windows ジョブは %s を実行する", (command) => {
    expect(ciJob("rust-windows")).toContain(`run: ${command}\n`);
  });
});

describe("CI は Android 向けの Rust コードを検証する", () => {
  it("rust-android ジョブは Android ターゲットでテストも含めて clippy を警告なしで通す", () => {
    expect(ciJob("rust-android")).toContain(
      "run: cargo clippy --manifest-path src-tauri/Cargo.toml --target aarch64-linux-android --all-targets -- -D warnings\n",
    );
  });

  it("rust-android ジョブは release.yml と同じ NDK を使う", () => {
    const ndk = jobBlock("release.yml", "android").match(/ndk;([\d.]+)/)?.[1];

    expect(ndk).toBeDefined();
    expect(ciJob("rust-android")).toContain(`ndk;${ndk}`);
  });
});

describe("Pages の書き込み権限は公開するジョブだけに付く", () => {
  it("ワークフロー全体の権限は読み取りだけ", () => {
    const permissions = readWorkflow("pages.yml").match(
      /^permissions:\n((?:  .*\n)*)/m,
    )?.[1];

    expect(permissions).toBe("  contents: read\n");
  });

  it("build ジョブは書き込み権限を持たない", () => {
    expect(jobBlock("pages.yml", "build")).not.toContain(": write");
  });

  it("deploy ジョブは公開に必要な権限を持つ", () => {
    const job = jobBlock("pages.yml", "deploy");

    expect(job).toContain("pages: write");
    expect(job).toContain("id-token: write");
  });
});
