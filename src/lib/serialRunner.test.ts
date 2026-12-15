import { describe, expect, it } from "vitest";
import { runSeriallyWithInterval } from "./serialRunner";

describe("runSeriallyWithInterval", () => {
  it("各件の開始を前の開始から指定間隔だけ空けて順に実行する", async () => {
    let clock = 0;
    const starts: number[] = [];
    await runSeriallyWithInterval(
      ["a", "b", "c"],
      async () => {
        starts.push(clock);
      },
      2000,
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    expect(starts).toEqual([0, 2000, 4000]);
  });

  it("所要時間が間隔より長い件の直後は待たずに次を開始する", async () => {
    let clock = 0;
    const starts: number[] = [];
    await runSeriallyWithInterval(
      ["a", "b"],
      async (item) => {
        starts.push(clock);
        if (item === "a") clock += 5000;
      },
      2000,
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    expect(starts).toEqual([0, 5000]);
  });

  it("実行しなかった件(false)の次は待たずに開始する", async () => {
    let clock = 0;
    const starts: number[] = [];
    await runSeriallyWithInterval(
      ["a", "b"],
      async (item) => {
        starts.push(clock);
        if (item === "a") return false;
      },
      2000,
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    expect(starts).toEqual([0, 0]);
  });
});
