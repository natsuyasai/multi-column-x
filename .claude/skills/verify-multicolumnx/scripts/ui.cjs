// メイン UI を、ユーザーと同じ実クリック・実キー入力で操作する（CDP + Playwright のロケーター）。
// 使い方（リポジトリルートで）: node .claude/skills/verify-multicolumnx/scripts/ui.cjs <コマンド>
//   state                      テーマ・言語・開いているダイアログ・カラム数を JSON で出す
//   snapshot [出力ファイル]    最前面のダイアログ（無ければ body）の ARIA スナップショット
//   click <role> <name> [--group=<グループ名>]   role と名前（完全一致）で 1 つだけ特定してクリック
//   check <name>               チェックボックスをクリック（状態を反転）
//   select <name> <選択肢>     コンボボックスを選択
//   fill <name> <値>           テキスト入力欄に入力
//   close-column <mcxtest-ラベル> テスト用カラムを閉じて削除を確定する（接頭辞が無ければ拒否）
//   press <キー>               例: Escape / Control+, / Shift+/
//   shot <png>                 メイン UI のスクリーンショット（カラムの中身は写らない）
// 対象が 0 個または 2 個以上なら何もせず終了コード 1。
"use strict";
const fs = require("fs");
const path = require("path");
const cdp = require(
  path.join(
    process.cwd(),
    ".claude/skills/autonomous-manual-test/scripts/cdp.cjs",
  ),
);

const argv = process.argv.slice(2);
const group = (argv.find((a) => a.startsWith("--group=")) || "").slice(8);
const [cmd, a, b] = argv.filter((x) => !x.startsWith("--group="));

async function scope(p) {
  const dialogs = p.locator("dialog[open]");
  const n = await dialogs.count();
  return n ? dialogs.nth(n - 1) : p.locator("body");
}

async function only(locator, what) {
  await locator
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  const n = await locator.count();
  if (n !== 1) throw new Error(`${what} に一致する要素が ${n} 個`);
  return locator;
}

function save(file, data) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, data);
}

(async () => {
  const { p } = await cdp.main();
  let root = await scope(p);
  if (group) root = root.getByRole("group", { name: group, exact: true });

  if (cmd === "state") {
    console.log(
      JSON.stringify(
        await p.evaluate(() => ({
          lang: document.documentElement.lang,
          theme: document.documentElement.dataset.theme,
          dialogs: [...document.querySelectorAll("dialog[open]")].map(
            (d) => d.querySelector("h2")?.textContent ?? "",
          ),
          columns: document.querySelectorAll(
            'button[aria-label="カラムを閉じる"]',
          ).length,
        })),
      ),
    );
  } else if (cmd === "snapshot") {
    const s = await root.ariaSnapshot();
    if (a) save(a, s);
    console.log(s);
  } else if (cmd === "click") {
    const l = await only(
      root.getByRole(a, { name: b, exact: true }),
      `${a} "${b}"`,
    );
    await l.click({ timeout: 5000 });
    console.log(`clicked ${a} "${b}"`);
  } else if (cmd === "check") {
    const l = await only(
      root.getByRole("checkbox", { name: a, exact: true }),
      `checkbox "${a}"`,
    );
    await l.click({ timeout: 5000 });
    console.log(`checkbox "${a}" => ${await l.isChecked()}`);
  } else if (cmd === "select") {
    const l = await only(
      root.getByRole("combobox", { name: a, exact: true }),
      `combobox "${a}"`,
    );
    await l.selectOption({ label: b }, { timeout: 5000 });
    console.log(`selected "${a}" = "${b}"`);
  } else if (cmd === "fill") {
    const l = await only(
      root.getByRole("textbox", { name: a, exact: true }),
      `textbox "${a}"`,
    );
    await l.fill(b, { timeout: 5000 });
    console.log(`filled "${a}" = "${b}"`);
  } else if (cmd === "close-column") {
    if (!a?.startsWith("mcxtest-"))
      throw new Error("拒否: mcxtest- で始まるテスト用カラムだけ削除できる");
    if (await p.locator("dialog[open]").count())
      throw new Error("ダイアログを閉じてから実行する");
    const hits = await p.evaluate((label) => {
      let n = 0;
      for (const btn of document.querySelectorAll(
        'button[aria-label="カラムを閉じる"]',
      )) {
        btn.removeAttribute("data-mcx-verify");
        let e = btn;
        for (let i = 0; i < 4 && e; i++) {
          e = e.parentElement;
          if (
            e &&
            e.textContent.includes(label) &&
            e.textContent.length < 200
          ) {
            btn.setAttribute("data-mcx-verify", "close");
            n++;
            break;
          }
        }
      }
      return n;
    }, a);
    if (hits !== 1) throw new Error(`一致するカラムが ${hits} 個`);
    await p.locator('[data-mcx-verify="close"]').click({ timeout: 5000 });
    const dialog = await only(
      p.getByRole("dialog", { name: "カラムの削除", exact: true }),
      "削除の確認ダイアログ",
    );
    const body = await dialog.innerText();
    if (!body.includes(`「${a}」`))
      throw new Error(`確認ダイアログの対象が違うため中止: ${body}`);
    await dialog
      .getByRole("button", { name: "削除する", exact: true })
      .click({ timeout: 5000 });
    await dialog.waitFor({ state: "hidden", timeout: 5000 });
    console.log(`removed column "${a}"`);
  } else if (cmd === "press") {
    await p.keyboard.press(a);
    console.log(`pressed ${a}`);
  } else if (cmd === "shot") {
    fs.mkdirSync(path.dirname(path.resolve(a)), { recursive: true });
    await p.screenshot({ path: a, timeout: 15000 });
    console.log(a);
  } else {
    throw new Error(
      "コマンド: state | snapshot | click | check | select | fill | close-column | press | shot",
    );
  }
  process.exit(0); // 接続を残さない（アプリは閉じない）
})().catch((e) => {
  console.error(e.message.split("\n")[0]);
  process.exit(1);
});
