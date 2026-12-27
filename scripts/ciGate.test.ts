import { describe, expect, it } from "vitest";
import { waitForCiSuccess } from "./ciGate.mjs";

const REPO = { owner: "natsuyasai", repo: "multi-column-x" };
const SHA = "b6d42887a191dc8b62f909317a10b461a2eb509d";

type Run = { status: string; conclusion: string | null; html_url: string };

const ciRun = (status: string, conclusion: string | null = null): Run => ({
  status,
  conclusion,
  html_url: `https://example.com/${status}/${conclusion}`,
});
const SUCCESS = ciRun("completed", "success");
const RUNNING = ciRun("in_progress");

/** 確認のたびに responses を順に返し、最後の応答を繰り返す */
const setup = (responses: Run[][]) => {
  const requests: Record<string, unknown>[] = [];
  let slept = 0;
  const github = {
    rest: {
      actions: {
        listWorkflowRuns: async (args: Record<string, unknown>) => {
          const index = Math.min(requests.length, responses.length - 1);
          requests.push(args);
          return { data: { workflow_runs: responses[index] } };
        },
      },
    },
  };
  const wait = () =>
    waitForCiSuccess({
      github,
      ...REPO,
      sha: SHA,
      sleep: async (ms: number) => {
        slept += ms;
      },
    });
  return { wait, requests, sleptMinutes: () => slept / 60_000 };
};

describe("waitForCiSuccess", () => {
  it("対象コミットの CI が成功していれば待たずに通る", async () => {
    const { wait, requests, sleptMinutes } = setup([[SUCCESS]]);

    await wait();

    expect(sleptMinutes()).toBe(0);
    expect(requests).toEqual([
      { ...REPO, workflow_id: "ci.yml", head_sha: SHA, per_page: 100 },
    ]);
  });

  it("CI の開始前や実行中なら終わるまで待ってから通る", async () => {
    const { wait, requests } = setup([[], [RUNNING], [SUCCESS]]);

    await wait();

    expect(requests).toHaveLength(3);
  });

  it.each(["failure", "cancelled", "timed_out"])(
    "CI の結果が %s なら実行の URL を示して失敗する",
    async (conclusion) => {
      const failed = ciRun("completed", conclusion);
      const { wait } = setup([[SUCCESS, failed, RUNNING]]);

      await expect(wait()).rejects.toThrow(failed.html_url);
    },
  );

  it("同じコミットの CI が複数あればすべて終わるまで待つ", async () => {
    const { wait, requests } = setup([
      [SUCCESS, RUNNING],
      [SUCCESS, SUCCESS],
    ]);

    await wait();

    expect(requests).toHaveLength(2);
  });

  it("CI の実行が見つからなければ数分で失敗する", async () => {
    const { wait, sleptMinutes } = setup([[]]);

    await expect(wait()).rejects.toThrow(`no CI run found for ${SHA}`);
    expect(sleptMinutes()).toBeLessThanOrEqual(5);
  });

  it("CI が終わらなければ上限時間で失敗する", async () => {
    const { wait, sleptMinutes } = setup([[RUNNING]]);

    await expect(wait()).rejects.toThrow("timed out waiting for CI");
    expect(sleptMinutes()).toBeLessThanOrEqual(30);
  });
});
