// settings.json 永続化の TLA+ モデルを検査する。
// 使い方（リポジトリルートで）: node .claude/skills/verify-settings-persistence/scripts/check.mjs [シナリオ名]
// 終了コード: 0 = 記録どおり / 1 = 記録と違う結果 / 2 = 実行できない / 3 = 記録どおりだが対象コードが変わった（STALE）
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TLA_VERSION = "1.7.4";
const JAR_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const JAR_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`;

const skillDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const coverage = JSON.parse(
  fs.readFileSync(path.join(skillDir, "coverage.json"), "utf8"),
);

const P1 = "BootKeepsSettings";
const P2 = "KillNeverBreaksMain";
const P3 = "NoStaleDisk";
const P4 = "UserSaveKept";

const BASE = {
  MaxUserSaves: 3,
  MaxExtSaves: 1,
  MaxBoundsSaves: 1,
  MaxPopupSaves: 1,
  MaxKills: 2,
  MaxExits: 1,
  MaxCorrupt: 1,
  MutUnlockedChange: "FALSE",
  MutSkipValidCheck: "FALSE",
  MutDirectWrite: "FALSE",
  MutNoPrevRestore: "FALSE",
  MutPluginExitSave: "FALSE",
};
// 並行保存の性質は、障害なし・2 回の保存で反例が出る
const QUIET = { MaxUserSaves: 2, MaxKills: 0, MaxExits: 0, MaxCorrupt: 0 };

// expect: null = 違反なし。性質名 = その違反が出る（記録済みの指摘、または壊しの検出）
// finding-stale-ext / finding-stale-bounds は、store.entries() を SAVE_LOCK の内側へ移して直した指摘。
// finding-bounds-reverts-user は、appSettings の読み取りと変更も内側へ移して直した指摘。
// 直したことが崩れていないかを見るため、同じ定数のまま残す。
const SCENARIOS = [
  { name: "crash-safety", inv: [P1, P2], set: {}, expect: null },
  {
    name: "finding-stale-ext",
    inv: [P3],
    set: { ...QUIET, MaxBoundsSaves: 0, MaxPopupSaves: 0 },
    expect: null,
  },
  {
    name: "finding-stale-bounds",
    inv: [P3],
    set: { ...QUIET, MaxExtSaves: 0, MaxPopupSaves: 0 },
    expect: null,
  },
  {
    name: "finding-bounds-reverts-user",
    inv: [P4],
    set: { ...QUIET, MaxExtSaves: 0, MaxPopupSaves: 0 },
    expect: null,
  },
  {
    // ポップアップの位置とサイズの記憶（別キーへ書くだけで appSettings を読まない）
    name: "concurrent-popup",
    inv: [P3, P4],
    set: { ...QUIET, MaxExtSaves: 0, MaxBoundsSaves: 0 },
    expect: null,
  },
  {
    name: "all-properties",
    inv: [P1, P2, P3, P4],
    set: {},
    expect: null,
  },
  {
    name: "mutation-unlocked-change",
    inv: [P4],
    set: {
      ...QUIET,
      MaxExtSaves: 0,
      MaxPopupSaves: 0,
      MutUnlockedChange: "TRUE",
    },
    expect: P4,
  },
  {
    name: "mutation-skip-valid-check",
    inv: [P1],
    set: { MutSkipValidCheck: "TRUE" },
    expect: P1,
  },
  {
    name: "mutation-direct-write",
    inv: [P2],
    set: { MutDirectWrite: "TRUE" },
    expect: P2,
  },
  {
    name: "mutation-no-prev-restore",
    inv: [P1],
    set: { MutNoPrevRestore: "TRUE" },
    expect: P1,
  },
  {
    // 終了時のプラグインの書き込みを止めていなかったときの不具合
    name: "mutation-plugin-exit-save",
    inv: [P2],
    set: { MutPluginExitSave: "TRUE" },
    expect: P2,
  },
];

function fail(message) {
  console.error(message);
  process.exit(2);
}

async function ensureJar() {
  const cache =
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA, "mcx-tla")
      : path.join(os.homedir(), ".cache", "mcx-tla");
  const jar = path.join(cache, `tla2tools-${TLA_VERSION}.jar`);
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  if (!fs.existsSync(jar)) {
    console.log(`downloading ${JAR_URL}`);
    const res = await fetch(JAR_URL);
    if (!res.ok) fail(`download failed: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha(bytes) !== JAR_SHA256) fail(`sha256 mismatch: ${sha(bytes)}`);
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(jar, bytes);
  }
  const actual = sha(fs.readFileSync(jar));
  if (actual !== JAR_SHA256) fail(`sha256 mismatch for ${jar}: ${actual}`);
  return jar;
}

function staleFiles() {
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-only", coverage.syncCommit, "--", ...coverage.files],
      // files はリポジトリルートからの相対パス。実行場所に依存させない
      { encoding: "utf8", cwd: path.resolve(skillDir, "..", "..", "..") },
    );
    return out.split("\n").filter(Boolean);
  } catch (e) {
    return fail(`git diff failed: ${e.message}`);
  }
}

/** TLC の反例を「ステップ名（書き手）」の列にする */
function trace(output) {
  const steps = [];
  let previous = null;
  for (const block of output.split(/^State \d+: /m).slice(1)) {
    const action = (block.match(/^<(\w+)/) || [, "Init"])[1];
    const pcText = (block.match(/\/\\ pc = (\[[^\]]*\])/) || [, ""])[1];
    const pc = Object.fromEntries(
      [...pcText.matchAll(/(\w+) \|-> "(\w+)"/g)].map((m) => [m[1], m[2]]),
    );
    if (action !== "Initial") {
      const moved = previous
        ? Object.keys(pc).filter((w) => pc[w] !== previous[w])
        : [];
      steps.push(moved.length === 1 ? `${action}(${moved[0]})` : action);
    }
    previous = pc;
  }
  return steps;
}

const jar = await ensureJar();
const only = process.argv[2];
const selected = SCENARIOS.filter((s) => !only || s.name === only);
if (!selected.length)
  fail(`unknown scenario. ${SCENARIOS.map((s) => s.name).join(" ")}`);

const stale = staleFiles();
if (stale.length) {
  console.log(
    `STALE: ${coverage.syncCommit.slice(0, 9)} 以降に対象コードが変わっています。モデルが今のコードを表すか確認してください:\n  ${stale.join("\n  ")}\n`,
  );
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "mcx-tla-"));
let mismatch = false;
for (const scenario of selected) {
  const dir = path.join(work, scenario.name);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(
    path.join(skillDir, "model", "SettingsPersistence.tla"),
    path.join(dir, "SettingsPersistence.tla"),
  );
  const constants = Object.entries({ ...BASE, ...scenario.set })
    .map(([k, v]) => `  ${k} = ${v}`)
    .join("\n");
  fs.writeFileSync(
    path.join(dir, "SettingsPersistence.cfg"),
    `SPECIFICATION Spec\nCONSTANTS\n${constants}\n${scenario.inv.map((i) => `INVARIANT ${i}`).join("\n")}\nCHECK_DEADLOCK FALSE\n`,
  );
  const run = spawnSync(
    process.env.JAVA || "java",
    [
      "-XX:+UseParallelGC",
      "-cp",
      jar,
      "tlc2.TLC",
      "-workers",
      "1",
      "-metadir",
      path.join(dir, "states"),
      "-config",
      "SettingsPersistence.cfg",
      "SettingsPersistence.tla",
    ],
    { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.error) fail(`java を実行できません: ${run.error.message}`);
  // 状態の保存先は大きくなるので残さない（spec / cfg / tlc.out は /statechart 用に残す）
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  const output = run.stdout + run.stderr;
  fs.writeFileSync(path.join(dir, "tlc.out"), output);
  const violated = (output.match(/Invariant (\w+) is violated/) || [])[1];
  const passed = output.includes("No error has been found");
  if (!violated && !passed)
    fail(`TLC error in ${scenario.name}:\n${output.slice(-3000)}`);
  const states = (output.match(/(\d+) distinct states found/g) || []).pop();
  const asRecorded = (violated ?? null) === scenario.expect;
  if (!asRecorded) mismatch = true;
  console.log(
    `${asRecorded ? "as recorded" : "UNEXPECTED "}  ${scenario.name}: ${violated ? `violates ${violated}` : "holds"} (${states ?? "?"})`,
  );
  if (violated && (scenario.name.startsWith("finding-") || !asRecorded)) {
    trace(output).forEach((s, i) => console.log(`      ${i + 1}. ${s}`));
  }
}
console.log(`\n各シナリオの spec / cfg / tlc.out: ${work}\nTLC jar: ${jar}`);
process.exit(mismatch ? 1 : stale.length ? 3 : 0);
