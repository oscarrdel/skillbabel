import { describe, expect, it } from "vitest";
import { activateWhen, MockRunner } from "../src/runners/mock.js";
import { countRuns, runSuite } from "../src/suite.js";
import { makeCases } from "./helpers.js";

const skill = { name: "commit-helper", dir: "/unused" };
const base = { skill, trials: 1, concurrency: 4, timeoutMs: 1000 };

describe("runSuite", () => {
  it("runs every case once per trial and keeps results in case order", async () => {
    const runner = new MockRunner(activateWhen(/positive/));
    const cases = makeCases(["en", "es"]);
    const results = await runSuite({ ...base, runner, cases, trials: 3 });
    expect(runner.calls).toHaveLength(countRuns(cases, 3));
    expect(results.map((r) => r.case.id)).toEqual(cases.map((c) => c.id));
    expect(results[0]?.trials).toHaveLength(3);
    expect(results.find((r) => r.case.id === "en-pos-1")?.trials.every((t) => t.activated)).toBe(
      true,
    );
    expect(results.find((r) => r.case.id === "en-neg-1")?.trials.some((t) => t.activated)).toBe(
      false,
    );
  });

  it("never exceeds the concurrency limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const runner = new MockRunner(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return {};
    });
    await runSuite({ ...base, runner, cases: makeCases(["en", "es", "zh"]), concurrency: 2 });
    expect(peak).toBe(2);
  });

  it("passes the prompt, timeout and model to the runner", async () => {
    const runner = new MockRunner();
    await runSuite({ ...base, runner, cases: makeCases(["en"]).slice(0, 1), model: "haiku" });
    expect(runner.calls[0]).toMatchObject({
      prompt: "en positive one",
      timeoutMs: 1000,
      model: "haiku",
    });
  });

  it("stops everything on a fatal error", async () => {
    const runner = new MockRunner(() => ({ error: "skill not loaded", fatal: true }));
    await expect(
      runSuite({ ...base, runner, cases: makeCases(["en", "es", "zh"]), concurrency: 1 }),
    ).rejects.toThrow(/Stopped: skill not loaded/);
    expect(runner.calls).toHaveLength(1);
  });

  it("fails fast when the first runs all error", async () => {
    const runner = new MockRunner(() => ({ error: "Invalid API key" }));
    await expect(
      runSuite({ ...base, runner, cases: makeCases(["en", "es", "zh", "ja"]), concurrency: 1 }),
    ).rejects.toThrow(/first 4 runs all failed.*Invalid API key/);
    expect(runner.calls).toHaveLength(4);
  });

  it("tolerates occasional errors once runs succeed", async () => {
    let n = 0;
    const runner = new MockRunner(() => (++n % 3 === 0 ? { error: "timed out" } : {}));
    const results = await runSuite({ ...base, runner, cases: makeCases(["en", "es"]) });
    expect(results.flatMap((r) => r.trials).filter((t) => t.error)).toHaveLength(2);
  });
});
