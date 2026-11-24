import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fixCommand } from "../src/commands/fix.js";
import { modelFor } from "../src/commands/run.js";
import { testCommand } from "../src/commands/test.js";
import type { Comparison } from "../src/report/compare.js";
import { MockRunner } from "../src/runners/mock.js";
import type { AgentRunner } from "../src/runners/types.js";
import { makeSkillDir, writeTestsFile } from "./helpers.js";

const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

const options = { agent: "all", trials: 1, concurrency: 2, timeout: 90, yes: true };

/** Activates on every positive prompt. */
const strong = () =>
  new MockRunner(({ prompt }) => ({ activated: !prompt.includes("negative") }), "1.0.0", {
    id: "alpha",
    displayName: "Alpha CLI",
  });
/** Activates only in English. */
const englishOnly = () =>
  new MockRunner(
    ({ prompt }) => ({ activated: prompt.startsWith("en") && !prompt.includes("negative") }),
    "2.0.0",
    { id: "beta", displayName: "Beta CLI", experimental: true },
  );
/** Not installed. */
const missing: AgentRunner = {
  id: "gamma",
  displayName: "Gamma CLI",
  check: async () => {
    throw new Error("gamma was not found on your PATH.");
  },
  run: async () => ({ activated: false, otherSkills: [], durationMs: 0 }),
};

async function compare(runners: AgentRunner[], extra: Record<string, unknown> = {}) {
  const dir = await makeSkillDir();
  await writeTestsFile(dir, ["en", "es"]);
  let output = "";
  const code = await testCommand(
    dir,
    { ...options, ...extra },
    {
      runners,
      color: false,
      write: (text) => {
        output += text;
      },
    },
  );
  return { dir, code, output };
}

describe("test --agent all", () => {
  it("compares agents side by side and lists the ones it skipped", async () => {
    stderr.mockClear();
    const { code, output } = await compare([strong(), englishOnly(), missing]);
    expect(code).toBe(0);
    expect(output).toContain("2 agents");
    expect(output).toMatch(/Language\s+Alpha CLI\s+Beta CLI\*/);
    expect(output).toMatch(/en English\s+100%\s+100%/);
    expect(output).toMatch(/es Spanish\s+100%\s+0%/);
    // Beta: Spanish 0% ÷ English 100% = 0.
    expect(output).toMatch(/Babel Score\s+100\s+0\n/);
    expect(output).toContain("* Experimental");
    expect(output).toContain("Skipped Gamma CLI: gamma was not found on your PATH.");
  });

  it("saves the comparison and prints it as JSON", async () => {
    const { dir, output } = await compare([strong(), englishOnly()], { json: true });
    const printed = JSON.parse(output) as Comparison;
    expect(printed.agents.map((r) => r.agent.id)).toEqual(["alpha", "beta"]);
    const saved = JSON.parse(
      await readFile(path.join(dir, ".skillbabel", "last-run-all.json"), "utf8"),
    ) as Comparison;
    expect(saved.agents).toHaveLength(2);
  });

  it("applies gates to every agent", async () => {
    stderr.mockClear();
    const { code } = await compare([strong(), englishOnly()], { minActivation: 50 });
    expect(code).toBe(1);
    expect(stderr.mock.calls.join("")).toMatch(
      /Beta CLI: Activation is below the minimum of 50% in Spanish/,
    );
  });

  it("keeps going when one agent fails mid-suite", async () => {
    const limited = new MockRunner(() => ({ error: "usage limit", fatal: true }), "3.0.0", {
      id: "limited",
      displayName: "Limited CLI",
    });
    const { output } = await compare([strong(), limited]);
    expect(output).toContain("1 agent");
    expect(output).toContain("Skipped Limited CLI: Stopped: usage limit");
  });

  it("is refused by fix, which tunes one agent at a time", async () => {
    const dir = await makeSkillDir();
    await writeTestsFile(dir, ["en", "es"]);
    await expect(fixCommand(dir, { ...options, attempts: 1 })).rejects.toThrow(
      /one agent at a time/,
    );
  });
});

describe("modelFor", () => {
  it("applies a plain model to every agent", () => {
    expect(modelFor("haiku", "claude")).toBe("haiku");
  });

  it("picks per-agent models from agent=model pairs", () => {
    const value = "claude=haiku, codex=gpt-5-mini";
    expect(modelFor(value, "claude")).toBe("haiku");
    expect(modelFor(value, "codex")).toBe("gpt-5-mini");
    expect(modelFor(value, "gemini")).toBeUndefined();
    expect(modelFor(undefined, "claude")).toBeUndefined();
  });
});
