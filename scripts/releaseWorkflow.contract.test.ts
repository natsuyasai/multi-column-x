import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./updater-test/constants.mjs";
import { publicDownloadPrefix } from "./updaterJson.mjs";

const readRepoFile = (...segments: string[]): string =>
  fs
    .readFileSync(path.join(REPO_ROOT, ...segments), "utf8")
    .replace(/\r\n/g, "\n");

/** release.yml からジョブのブロック（`  <job名>:` の次の行から、次の同じ字下げの行の手前まで）を切り出す。 */
const jobBlock = (jobName: string): string => {
  const match = readRepoFile(".github", "workflows", "release.yml").match(
    new RegExp(`^  ${jobName}:\\n([\\s\\S]*?)(?=^  \\S|(?![\\s\\S]))`, "m"),
  );
  return match ? match[1] : "";
};

/** ジョブの `needs: [a, b]`（または `needs: a`）に並ぶジョブ名 */
const needsOf = (jobName: string): string[] => {
  const match = jobBlock(jobName).match(/^    needs:\s*\[?([^\]\n]*)\]?$/m);
  return match ? match[1].split(",").map((name) => name.trim()) : [];
};

describe("リリースワークフローは latest.json の url を書き換えてから確定する", () => {
  it("latest.json の書き換えジョブはデスクトップの全ビルドの後に動く", () => {
    const job = jobBlock("rewrite-updater-json");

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

  it("書き換え先の URL はアプリが latest.json を取得する場所と同じ", () => {
    const conf = JSON.parse(readRepoFile("src-tauri", "tauri.conf.json"));

    expect(conf.plugins.updater.endpoints[0]).toBe(
      `${publicDownloadPrefix({ owner: "natsuyasai", repo: "multi-column-x" })}latest.json`,
    );
  });
});
