/**
 * リリース対象のコミットの CI が成功していることの確認
 * @module ciGate
 */

const POLL_MS = 30_000;
/** push の直後にリリースを始めると、CI の実行がまだ一覧に無いことがある */
const APPEAR_TIMEOUT_MS = 3 * 60_000;
const TIMEOUT_MS = 30 * 60_000;

/**
 * 対象コミットの CI（ci.yml）がすべて成功するまで待つ。失敗・実行なし・時間切れは例外にする。
 *
 * @param {{ github: any; owner: string; repo: string; sha: string; sleep?: (ms: number) => Promise<unknown> }} params
 */
export const waitForCiSuccess = async ({
  github,
  owner,
  repo,
  sha,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) => {
  for (let waited = 0; ; waited += POLL_MS) {
    const { data } = await github.rest.actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: "ci.yml",
      head_sha: sha,
      per_page: 100,
    });
    const runs = data.workflow_runs;
    const failed = runs.find(
      (run) => run.status === "completed" && run.conclusion !== "success",
    );
    if (failed) {
      throw new Error(`CI did not succeed for ${sha}: ${failed.html_url}`);
    }
    if (runs.length > 0 && runs.every((run) => run.status === "completed")) {
      return;
    }
    if (runs.length === 0 && waited >= APPEAR_TIMEOUT_MS) {
      throw new Error(`no CI run found for ${sha}`);
    }
    if (waited >= TIMEOUT_MS) {
      throw new Error(`timed out waiting for CI on ${sha}`);
    }
    await sleep(POLL_MS);
  }
};
