import { describe, expect, it } from "vitest";
import { publicDownloadPrefix } from "./updaterJson.mjs";
import { jobBlock, readRepoFile } from "./workflowContract";

const releaseJob = (jobName: string): string =>
  jobBlock("release.yml", jobName);

/** ジョブの `needs: [a, b]`（または `needs: a`）に並ぶジョブ名 */
const needsOf = (jobName: string): string[] => {
  const match = releaseJob(jobName).match(/^    needs:\s*\[?([^\]\n]*)\]?$/m);
  return match ? match[1].split(",").map((name) => name.trim()) : [];
};

describe("リリースワークフローは latest.json の url を書き換えてから確定する", () => {
  it("latest.json の書き換えジョブはデスクトップの全ビルドの後に動く", () => {
    const job = releaseJob("rewrite-updater-json");

    expect(needsOf("rewrite-updater-json")).toEqual([
      "create-release",
      "desktop",
    ]);
    expect(job).toContain("updaterJson.mjs");
    expect(job).toContain("rewriteReleaseUpdaterJson");
    expect(job).toContain("${{ needs.create-release.outputs.release_id }}");
  });

  it("下書きリリースの確定は latest.json の書き換えを待つ", () => {
    expect(needsOf("publish-release")).toContain("rewrite-updater-json");
  });

  it("最後のジョブは全ジョブの成功を待ち、公開済みのリリースを下書きへ戻さない", () => {
    expect(needsOf("publish-release")).toEqual([
      "create-release",
      "desktop",
      "android",
      "rewrite-updater-json",
    ]);
    expect(releaseJob("publish-release")).not.toContain("updateRelease");
    expect(releaseJob("publish-release")).not.toMatch(/draft:/);
  });

  it("書き換え先の URL はアプリが latest.json を取得する場所と同じ", () => {
    const conf = JSON.parse(readRepoFile("src-tauri", "tauri.conf.json"));

    expect(conf.plugins.updater.endpoints[0]).toBe(
      `${publicDownloadPrefix({ owner: "natsuyasai", repo: "multi-column-x" })}latest.json`,
    );
  });
});

describe("リリースワークフローは CI が成功したコミットだけをビルドする", () => {
  it("タグと下書きを作る前に CI の成功を確認し、ビルドはそのジョブを待つ", () => {
    const job = releaseJob("create-release");
    const gate = job.indexOf("await waitForCiSuccess(");

    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(job.indexOf("createRef("));
    expect(gate).toBeLessThan(job.indexOf("createRelease("));
    expect(job).toMatch(/^      actions: read$/m);
    expect(needsOf("desktop")).toContain("create-release");
    expect(needsOf("android")).toContain("create-release");
  });
});

describe("リリースワークフローはデスクトップを1回だけビルドし、出荷物を検査する", () => {
  /** コメント行を除いた desktop ジョブ */
  const desktopSteps = (): string =>
    releaseJob("desktop").replace(/^\s*#.*$/gm, "");

  it("ビルドは tauri-action の1回だけで、tauri build を直接実行しない", () => {
    const job = desktopSteps();

    expect(job.match(/uses: tauri-apps\/tauri-action@/g)).toHaveLength(1);
    expect(job).not.toMatch(/\btauri(:| )build\b/);
  });

  it("AppImage の検査は tauri-action の後に実行する", () => {
    const job = desktopSteps();
    const build = job.indexOf("uses: tauri-apps/tauri-action@");
    const verify = job.indexOf("./scripts/verify-appimage-media.sh");

    expect(build).toBeGreaterThanOrEqual(0);
    expect(verify).toBeGreaterThan(build);
  });
});
