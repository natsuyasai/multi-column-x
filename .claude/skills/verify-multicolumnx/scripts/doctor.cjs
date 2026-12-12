// 「このインスタンスは操作してよいか」を読み取りだけで判定する。
// 使い方（リポジトリルートで）: node .claude/skills/verify-multicolumnx/scripts/doctor.cjs <pidファイル>
// すべて OK なら終了コード 0。1 つでも NG なら 1。
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const repo = process.cwd();
const cdp = require(
  path.join(repo, ".claude/skills/autonomous-manual-test/scripts/cdp.cjs"),
);
const exe = path.join(repo, "src-tauri/target/release/multicolumnx.exe");

let failed = false;
function check(ok, name, detail) {
  if (!ok) failed = true;
  console.log(`${ok ? "OK" : "NG"}  ${name}: ${detail}`);
}
const ps = (script) =>
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`,
    ],
    { encoding: "utf8" },
  ).trim();

(async () => {
  const pidFile = process.argv[2];
  if (!pidFile) {
    console.error("usage: doctor.cjs <pidファイル>");
    process.exit(2);
  }
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());

  const procs = [].concat(
    JSON.parse(
      ps(
        "ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \"Name='multicolumnx.exe'\" | Select-Object ProcessId,ExecutablePath)",
      ) || "[]",
    ),
  );
  check(
    procs.length === 1 && procs[0].ProcessId === pid,
    "プロセス",
    `起動中=${procs.map((p) => `${p.ProcessId} ${p.ExecutablePath}`).join(" / ") || "なし"} 期待PID=${pid}`,
  );
  const mine = procs.find((p) => p.ProcessId === pid);
  check(
    !!mine &&
      path.resolve(mine.ExecutablePath).toLowerCase() === exe.toLowerCase(),
    "実行ファイル",
    mine?.ExecutablePath ?? "PID のプロセスがない",
  );

  const built = fs.statSync(exe).mtimeMs;
  const committed =
    Number(
      execFileSync(
        "git",
        ["log", "-1", "--format=%ct", "--", "src", "src-tauri", "package.json"],
        { encoding: "utf8" },
      ).trim(),
    ) * 1000;
  check(
    built >= committed,
    "ビルドの鮮度",
    `exe=${new Date(built).toISOString()} 最終ソースコミット=${new Date(committed).toISOString()}`,
  );
  const dirty = execFileSync(
    "git",
    ["status", "--short", "--", "src", "src-tauri"],
    { encoding: "utf8" },
  ).trim();
  console.log(
    `--  未コミットのソース変更: ${dirty ? `あり（exe に含まれるか確認する）\n${dirty}` : "なし"}`,
  );

  const port = cdp.ports().main;
  let chain = "";
  try {
    chain = ps(
      `$id=(Get-NetTCPConnection -State Listen -LocalPort ${Number(port)} -ErrorAction Stop | Select-Object -First 1).OwningProcess; ` +
        "$r=@(); while($id -and $r.Count -lt 6){$r+=$id; $id=(Get-CimInstance Win32_Process -Filter \"ProcessId=$id\").ParentProcessId}; $r -join ','",
    );
  } catch {
    chain = "";
  }
  check(
    chain.split(",").includes(String(pid)),
    "CDP ポートの所有者",
    `port=${port} 親子チェーン=${chain || "待ち受けなし（古い DevToolsActivePort の可能性）"}`,
  );

  try {
    const { p } = await cdp.main();
    const s = await p.evaluate(() => ({
      lang: document.documentElement.lang,
      theme: document.documentElement.dataset.theme,
      columns: document.querySelectorAll('button[aria-label="カラムを閉じる"]')
        .length,
      dialogs: document.querySelectorAll("dialog[open]").length,
    }));
    check(true, "メイン UI", JSON.stringify(s));
    check(s.lang === "ja", "表示言語", `${s.lang}（手順のセレクタは ja 前提）`);
    check(
      s.dialogs === 0,
      "開いているダイアログ",
      `${s.dialogs} 個（0 から始める）`,
    );
  } catch (e) {
    check(false, "メイン UI", e.message);
  }
  process.exit(failed ? 1 : 0);
})();
