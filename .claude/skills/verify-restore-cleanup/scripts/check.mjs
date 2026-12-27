// 復元の排他・データフォルダの削除予定（Quint）と、復元ペイロードの構造（Alloy）を検査する。
// 使い方（リポジトリルートで）: node .claude/skills/verify-restore-cleanup/scripts/check.mjs [シナリオ名]
// 終了コード: 0 = 記録どおり / 1 = 記録と違う結果 / 2 = 実行できない / 3 = 記録どおりだが対象コードが変わった（STALE）
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const QUINT_VERSION = "0.35.0";
const ALLOY_VERSION = "6.2.0";
const ALLOY_SHA256 =
  "6b8c1cb5bc93bedfc7c61435c4e1ab6e688a242dc702a394628d9a9801edb78d";
const ALLOY_URL = `https://github.com/AlloyTools/org.alloytools.alloy/releases/download/v${ALLOY_VERSION}/org.alloytools.alloy.dist.jar`;

const skillDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const modelDir = path.join(skillDir, "model");
const repoRoot = path.resolve(skillDir, "..", "..", "..");
const coverage = JSON.parse(
  fs.readFileSync(path.join(skillDir, "coverage.json"), "utf8"),
);
const cache =
  process.platform === "win32"
    ? path.join(process.env.LOCALAPPDATA, "mcx-formal")
    : path.join(os.homedir(), ".cache", "mcx-formal");

const R1 = "R1_RestoreNotOverwritten";
const R2 = "R2_NoSilentDrop";
const R3 = "R3_QuiescentConsistent";
const R4 = "R4_FlagReleased";
const D1 = "D1_NeverDeleteActive";
const D2 = "D2_NoLostPending";
const D3 = "D3_StartupCleanupRuns";
const D4 = "D4_AddingRecorded";
const D5 = "D5_ActiveNotPending";
const D6 = "D6_NothingLeftBehind";
const D7 = "D7_NeverDeleteReferenced";

// expect: null = 違反なし。性質名 = その違反が出る（記録済みの指摘、または壊しの検出）
// step: 次の状態を作るアクション（省略時は step。壊しを別のアクションで表すときに使う）
// steps: Apalache が調べる手数の上限（この手数以内のすべての順序で成立 / 違反を調べる）
const QUINT = [
  {
    name: "restore",
    file: "Restore.qnt",
    main: "current",
    inv: [R1, R2, R4],
    steps: 14,
    expect: null,
  },
  {
    name: "restore-no-account-ops",
    file: "Restore.qnt",
    main: "noAccountOps",
    inv: [R1, R2, R3, R4],
    steps: 14,
    expect: null,
  },
  {
    name: "finding-account-op-during-restore",
    file: "Restore.qnt",
    main: "current",
    inv: [R3],
    steps: 14,
    expect: null,
  },
  {
    name: "mutation-no-deferred-save",
    file: "Restore.qnt",
    main: "mutNoDeferredSave",
    inv: [R3],
    steps: 14,
    expect: R3,
  },
  {
    name: "mutation-skip-flush",
    file: "Restore.qnt",
    main: "mutSkipFlush",
    inv: [R1],
    steps: 14,
    expect: R1,
  },
  {
    name: "mutation-check-in-chain",
    file: "Restore.qnt",
    main: "mutCheckInChain",
    inv: [R2],
    steps: 14,
    expect: R2,
  },
  {
    name: "mutation-no-finally",
    file: "Restore.qnt",
    main: "mutNoFinally",
    inv: [R4],
    steps: 14,
    expect: R4,
  },
  {
    name: "cleanup-guard",
    file: "Cleanup.qnt",
    main: "current",
    inv: [D1],
    steps: 10,
    expect: null,
  },
  {
    name: "finding-lost-pending",
    file: "Cleanup.qnt",
    main: "currentNoStray",
    inv: [D2],
    steps: 10,
    expect: null,
  },
  {
    name: "finding-startup-skipped",
    file: "Cleanup.qnt",
    main: "current",
    inv: [D3],
    steps: 10,
    expect: null,
  },
  {
    name: "mutation-ready-only-deps",
    file: "Cleanup.qnt",
    main: "current",
    step: "stepReadyOnlyDeps",
    inv: [D3],
    steps: 10,
    expect: D3,
  },
  {
    name: "mutation-replace-all",
    file: "Cleanup.qnt",
    main: "mutReplaceAll",
    inv: [D2],
    steps: 10,
    expect: D2,
  },
  {
    name: "mutation-no-guard",
    file: "Cleanup.qnt",
    main: "mutNoGuard",
    inv: [D1],
    steps: 10,
    expect: D1,
  },
  {
    name: "adding-guard",
    file: "Cleanup.qnt",
    main: "adding",
    inv: [D1],
    steps: 6,
    expect: null,
  },
  {
    name: "adding-lost-pending",
    file: "Cleanup.qnt",
    main: "addingNoStray",
    inv: [D2],
    steps: 6,
    expect: null,
  },
  {
    name: "adding-recorded",
    file: "Cleanup.qnt",
    main: "addingNoStray",
    inv: [D4],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-no-adding-guard",
    file: "Cleanup.qnt",
    main: "mutNoAddingGuard",
    inv: [D1],
    steps: 6,
    expect: D1,
  },
  {
    name: "mutation-drop-adding",
    file: "Cleanup.qnt",
    main: "mutDropAdding",
    inv: [D4],
    steps: 6,
    expect: D4,
  },
  {
    name: "mutation-column-drop-unrecorded",
    file: "Cleanup.qnt",
    main: "mutDropUnrecorded",
    inv: [D2],
    steps: 6,
    expect: D2,
  },
  {
    name: "reappear-guard",
    file: "Cleanup.qnt",
    main: "reappear",
    inv: [D1],
    steps: 10,
    expect: null,
  },
  {
    name: "reappear-lost-pending",
    file: "Cleanup.qnt",
    main: "reappearNoStray",
    inv: [D2],
    steps: 10,
    expect: null,
  },
  {
    name: "reappear-adding-lost-pending",
    file: "Cleanup.qnt",
    main: "reappearAdding",
    inv: [D2],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-forget-on-delete",
    file: "Cleanup.qnt",
    main: "mutForgetOnDelete",
    inv: [D2],
    steps: 6,
    expect: D2,
  },
  {
    name: "mutation-forget-on-retry",
    file: "Cleanup.qnt",
    main: "mutForgetOnRetry",
    inv: [D2],
    steps: 6,
    expect: D2,
  },
  {
    name: "revive-guard",
    file: "Cleanup.qnt",
    main: "revive",
    inv: [D1],
    steps: 6,
    expect: null,
  },
  {
    name: "revive-lost-pending",
    file: "Cleanup.qnt",
    main: "revive",
    inv: [D2],
    steps: 6,
    expect: null,
  },
  {
    name: "revive-not-pending",
    file: "Cleanup.qnt",
    main: "revive",
    inv: [D5],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-keep-revived",
    file: "Cleanup.qnt",
    main: "mutKeepRevived",
    inv: [D5],
    steps: 6,
    expect: D5,
  },
  {
    name: "mutation-keep-leftover",
    file: "Cleanup.qnt",
    main: "mutKeepLeftover",
    inv: [D2],
    steps: 6,
    expect: D2,
  },
  {
    name: "sweep-guard",
    file: "Cleanup.qnt",
    main: "sweep",
    inv: [D1],
    steps: 6,
    expect: null,
  },
  {
    name: "sweep-nothing-left",
    file: "Cleanup.qnt",
    main: "sweep",
    inv: [D6],
    steps: 6,
    expect: null,
  },
  {
    name: "sweep-not-pending",
    file: "Cleanup.qnt",
    main: "sweep",
    inv: [D5],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-keep-replaced",
    file: "Cleanup.qnt",
    main: "mutKeepReplaced",
    inv: [D6],
    steps: 6,
    expect: D6,
  },
  {
    name: "mutation-late-scan",
    file: "Cleanup.qnt",
    main: "mutLateScan",
    inv: [D1],
    steps: 6,
    expect: D1,
  },
  {
    name: "mutation-no-keep",
    file: "Cleanup.qnt",
    main: "mutNoKeep",
    inv: [D1],
    steps: 6,
    expect: D1,
  },
  {
    name: "unsaved-switch",
    file: "Cleanup.qnt",
    main: "unsaved",
    inv: [D7],
    steps: 6,
    expect: null,
  },
  {
    name: "unsaved-recorded",
    file: "Cleanup.qnt",
    main: "unsaved",
    inv: [D4],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-ignore-unsaved",
    file: "Cleanup.qnt",
    main: "mutIgnoreUnsaved",
    inv: [D7],
    steps: 6,
    expect: D7,
  },
  {
    name: "unsaved-no-lost-pending",
    file: "Cleanup.qnt",
    main: "unsaved",
    inv: [D2],
    steps: 6,
    expect: null,
  },
  {
    name: "mutation-drop-unsaved",
    file: "Cleanup.qnt",
    main: "mutDropUnsaved",
    inv: [D7],
    steps: 6,
    expect: D7,
  },
  {
    name: "mutation-retry-unsaved",
    file: "Cleanup.qnt",
    main: "mutRetryUnsaved",
    inv: [D7],
    steps: 6,
    expect: D7,
  },
];

// Alloy の check: "UNSAT" = 反例なし、"SAT" = 反例あり（run は "SAT" = 例がある）
const ALLOY = [
  {
    name: "payload",
    file: "RestorePayload.als",
    commands: {
      A1_PayloadAcceptedByRust: "UNSAT",
      A2_CellsUnique: "UNSAT",
      A3_Dense: "UNSAT",
      A4_ExternalDataDirNotShared: "UNSAT",
      A5_RelativeOrderKept: "UNSAT",
      Mut_NoRowTiebreak_A2: "SAT",
      Mut_KeepExternalAccount_A1: "SAT",
      Mut_SkipColCompaction_A3: "SAT",
      Mut_RowDescending_A5: "SAT",
      Mut_NoForbiddenCheck_A4: "SAT",
      // 前提が矛盾せず、成立が自明でないこと（run は SAT = 例がある）
      NonEmpty: "SAT",
    },
  },
];

function fail(message) {
  console.error(message);
  process.exit(2);
}

function ensureQuint() {
  const dir = path.join(cache, `quint-${QUINT_VERSION}`);
  const cli = path.join(
    dir,
    "node_modules",
    "@informalsystems",
    "quint",
    "dist",
    "src",
    "cli.js",
  );
  if (!fs.existsSync(cli)) {
    console.log(
      `installing @informalsystems/quint@${QUINT_VERSION} into ${dir}`,
    );
    fs.mkdirSync(dir, { recursive: true });
    // Node に同梱の npm を node で直接動かす（Windows の npm.cmd はシェル経由でしか起動できないため）
    const npmCli = path.join(
      path.dirname(process.execPath),
      "node_modules",
      "npm",
      "bin",
      "npm-cli.js",
    );
    const [command, prefix] = fs.existsSync(npmCli)
      ? [process.execPath, [npmCli]]
      : ["npm", []];
    const npm = spawnSync(
      command,
      [
        ...prefix,
        "install",
        "--prefix",
        dir,
        "--no-save",
        "--ignore-scripts",
        `@informalsystems/quint@${QUINT_VERSION}`,
      ],
      { stdio: "inherit" },
    );
    if (npm.status !== 0 || !fs.existsSync(cli)) fail("quint install failed");
  }
  return cli;
}

async function ensureAlloy() {
  const jar = path.join(cache, `alloy-${ALLOY_VERSION}.jar`);
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  if (!fs.existsSync(jar)) {
    console.log(`downloading ${ALLOY_URL}`);
    const res = await fetch(ALLOY_URL);
    if (!res.ok) fail(`download failed: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha(bytes) !== ALLOY_SHA256) fail(`sha256 mismatch: ${sha(bytes)}`);
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(jar, bytes);
  }
  const actual = sha(fs.readFileSync(jar));
  if (actual !== ALLOY_SHA256) fail(`sha256 mismatch for ${jar}: ${actual}`);
  return jar;
}

function staleFiles() {
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-only", coverage.syncCommit, "--", ...coverage.files],
      { encoding: "utf8", cwd: repoRoot },
    );
    return out.split("\n").filter(Boolean);
  } catch (e) {
    return fail(`git diff failed: ${e.message}`);
  }
}

/** Quint の反例を「状態ごとに変わった変数」の列にする */
function quintTrace(output) {
  const states = output.split(/^\[State \d+\]/m).slice(1);
  let previous = {};
  return states.map((block, i) => {
    const vars = Object.fromEntries(
      [...block.matchAll(/^\s+\w+::\w+::(\w+): (.*?),?$/gm)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    const changed = Object.keys(vars)
      .filter((k) => i === 0 || vars[k] !== previous[k])
      .map((k) => `${k}=${vars[k]}`);
    previous = vars;
    return `  ${i}: ${changed.join(" ")}`;
  });
}

function runQuint(cli, scenario, work) {
  const run = spawnSync(
    process.execPath,
    [
      cli,
      "verify",
      `--main=${scenario.main}`,
      ...(scenario.step ? [`--step=${scenario.step}`] : []),
      `--invariant=${scenario.inv.join(",")}`,
      `--max-steps=${scenario.steps}`,
      path.join(modelDir, scenario.file),
    ],
    { encoding: "utf8", cwd: work, maxBuffer: 64 * 1024 * 1024 },
  );
  const out = `${run.stdout}${run.stderr}`;
  if (/error: (parsing|typechecking) failed|Error \[QNT/.test(out)) {
    console.error(out);
    fail(`quint could not check ${scenario.name}`);
  }
  if (run.status === 0 && /No violation found/.test(out))
    return { got: null, out };
  const broken = [...out.matchAll(/❌ (\w+)/g)].map((m) => m[1]);
  if (run.status === 1 && broken.length) return { got: broken.join(","), out };
  console.error(out);
  return fail(
    `unexpected quint result for ${scenario.name} (exit ${run.status})`,
  );
}

function runAlloy(jar, scenario, work) {
  const results = {};
  for (const [command, expect] of Object.entries(scenario.commands)) {
    const outDir = path.join(work, `${scenario.name}-${command}`);
    const run = spawnSync(
      process.env.JAVA || "java",
      [
        "-jar",
        jar,
        "exec",
        "-f",
        "-n",
        "-s",
        "minisat",
        "-c",
        command,
        "-o",
        outDir,
        path.join(modelDir, scenario.file),
      ],
      { encoding: "utf8", cwd: work, maxBuffer: 64 * 1024 * 1024 },
    );
    const out = `${run.stdout}${run.stderr}`;
    // 結果の表の行: "00. check <名前>  0  UNSAT" / 反例ありは "00. check <名前>  0  1/1  SAT"
    const m = out.match(
      new RegExp(`(?:check|run)\\s+${command}\\s.*?\\b(UNSAT|SAT)\\s*$`, "m"),
    );
    if (run.status !== 0 || !m) {
      console.error(out);
      fail(`alloy could not check ${command}`);
    }
    results[command] = { got: m[1], expect };
  }
  return results;
}

const only = process.argv[2];
const quintSel = QUINT.filter((s) => !only || s.name === only);
const alloySel = ALLOY.filter((s) => !only || s.name === only);
if (!quintSel.length && !alloySel.length)
  fail(
    `unknown scenario. ${[...QUINT, ...ALLOY].map((s) => s.name).join(" ")}`,
  );

const stale = staleFiles();
if (stale.length) {
  console.log(
    `STALE: ${coverage.syncCommit.slice(0, 9)} 以降に対象コードが変わっています。モデルが今のコードを表すか確認してください:\n  ${stale.join("\n  ")}\n`,
  );
}

// Apalache の出力（_apalache-out）をリポジトリへ置かないよう、作業場所を一時フォルダにする
const work = fs.mkdtempSync(path.join(os.tmpdir(), "mcx-formal-"));
let mismatch = false;

if (quintSel.length) {
  const cli = ensureQuint();
  for (const scenario of quintSel) {
    const { got, out } = runQuint(cli, scenario, work);
    const ok = got === scenario.expect;
    if (!ok) mismatch = true;
    const label = got ? `violated ${got}` : `holds ${scenario.inv.join(",")}`;
    console.log(
      `${ok ? "OK        " : "UNEXPECTED"} quint ${scenario.name}: ${label} (<= ${scenario.steps} steps, expect ${scenario.expect ?? "none"})`,
    );
    if (got) console.log(quintTrace(out).join("\n"));
  }
}

if (alloySel.length) {
  const jar = await ensureAlloy();
  for (const scenario of alloySel) {
    for (const [command, { got, expect }] of Object.entries(
      runAlloy(jar, scenario, work),
    )) {
      const ok = got === expect;
      if (!ok) mismatch = true;
      const label =
        command === "NonEmpty"
          ? got === "SAT"
            ? "instance found"
            : "no instance"
          : got === "UNSAT"
            ? "no counterexample"
            : "counterexample";
      console.log(
        `${ok ? "OK        " : "UNEXPECTED"} alloy ${scenario.name}/${command}: ${label} (expect ${expect})`,
      );
    }
  }
}

console.log(`\nmodels: ${modelDir}\nwork: ${work}`);
if (mismatch) process.exit(1);
if (stale.length) process.exit(3);
