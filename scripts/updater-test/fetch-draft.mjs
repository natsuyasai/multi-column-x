import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import {
  ARTIFACTS_BACKUP_DIR,
  ARTIFACTS_DIR,
  DRAFT_STAGING_DIR,
  GITHUB_REPO,
} from "./constants.mjs";
import { DraftFetchError } from "./draft.mjs";
import { fetchDraft } from "./fetchDraft.mjs";
import { createGhClient } from "./ghClient.mjs";

const PLATFORM_LABELS = /** @type {const} */ ([
  ["windows", "Windows"],
  ["linux", "Linux"],
  ["apk", "Android"],
]);

/**
 * @param {string[]} argv
 * @returns {{ releaseId: number | undefined }}
 */
function parseFetchArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { "release-id": { type: "string" } },
    strict: true,
  });
  const raw = values["release-id"];
  if (raw === undefined) return { releaseId: undefined };
  if (!/^\d+$/.test(raw)) {
    throw new DraftFetchError(
      `--release-id には数値のリリース ID を指定してください（指定値: ${raw}）`,
    );
  }
  return { releaseId: Number(raw) };
}

async function main() {
  const { releaseId } = parseFetchArgs(process.argv.slice(2));
  const client = createGhClient({
    repo: GITHUB_REPO,
    spawn,
    env: process.env,
  });
  const { releaseJson } = await fetchDraft({
    client,
    workDir: {
      artifactsDir: ARTIFACTS_DIR,
      stagingDir: DRAFT_STAGING_DIR,
      backupDir: ARTIFACTS_BACKUP_DIR,
    },
    releaseId,
    log: (line) => console.log(line),
  });

  const platforms = PLATFORM_LABELS.filter(([key]) => releaseJson[key]).map(
    ([, label]) => label,
  );
  console.log("");
  console.log("下書きの取得が完了しました。");
  console.log(`  対象バージョン: ${releaseJson.version}`);
  console.log(`  含まれるプラットフォーム: ${platforms.join(", ")}`);
  console.log("");
  console.log("次の手順:");
  console.log(
    "  1. 配信サーバーを（再）起動してください: pnpm updater-test:serve",
  );
  console.log(
    "  2. 旧版をビルドしてインストールしてください（下書きより小さいバージョンを指定）:",
  );
  console.log(
    "     pnpm updater-test:build --target windows --role old --draft --version <下書きより小さい版>",
  );
}

main().catch((err) => {
  if (err instanceof DraftFetchError) {
    console.error(err.message);
  } else {
    console.error(err);
  }
  process.exit(1);
});
