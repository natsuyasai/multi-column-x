// GitHub Actions のワークフローを契約テストで読むための共通ヘルパー
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./updater-test/constants.mjs";

export const readRepoFile = (...segments: string[]): string =>
  fs
    .readFileSync(path.join(REPO_ROOT, ...segments), "utf8")
    .replace(/\r\n/g, "\n");

export const readWorkflow = (fileName: string): string =>
  readRepoFile(".github", "workflows", fileName);

/** ワークフローからジョブのブロック（`  <job名>:` の次の行から、次の同じ字下げの行の手前まで）を切り出す。 */
export const jobBlock = (fileName: string, jobName: string): string => {
  const match = readWorkflow(fileName).match(
    new RegExp(`^  ${jobName}:\\n([\\s\\S]*?)(?=^  \\S|(?![\\s\\S]))`, "m"),
  );
  return match ? match[1] : "";
};
