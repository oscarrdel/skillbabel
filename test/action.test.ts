import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { escapeCommand, getInput, installClaudeCode, runAction } from "../src/action.js";
import { MockRunner } from "../src/runners/mock.js";
import { makeSkillDir, tempDir, writeTestsFile } from "./helpers.js";

vi.spyOn(process.stderr, "write").mockImplementation(() => true);
const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

/** English always activates; other languages only on their first positive prompt. */
const runner = () =>
  new MockRunner(({ prompt }) => ({
    activated: prompt.includes("positive") && (prompt.startsWith("en") || prompt.includes("one")),
  }));

async function actionEnv(inputs: Record<string, string>) {
  const dir = await makeSkillDir();
  await writeTestsFile(dir, ["en", "es"]);
  const scratch = await tempDir();
  const env: NodeJS.ProcessEnv = {
    GITHUB_OUTPUT: path.join(scratch, "output"),
    GITHUB_STEP_SUMMARY: path.join(scratch, "summary"),
    "INPUT_SKILL-DIR": dir,
  };
  await writeFile(env.GITHUB_OUTPUT as string, "");
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  return { dir, env };
}

describe("action inputs", () => {
  it("reads inputs the way the runner passes them", () => {
    expect(getInput("skill-dir", { "INPUT_SKILL-DIR": " skills/x " })).toBe("skills/x");
    expect(getInput("min score", { INPUT_MIN_SCORE: "80" })).toBe("80");
    expect(getInput("langs", {})).toBe("");
  });

  it("escapes workflow command messages", () => {
    expect(escapeCommand("50% done\nnext")).toBe("50%25 done%0Anext");
  });

  it("refuses an unsafe Claude Code version before running anything", async () => {
    await expect(installClaudeCode("1.0; rm -rf ~")).rejects.toThrow(/claude-code-version/);
  });
});

describe("runAction", () => {
  it("runs the tests and writes outputs and the step summary", async () => {
    const { env } = await actionEnv({ "min-score": "30" });
    expect(await runAction({ runner: runner(), env })).toBe(0);

    const output = await readFile(env.GITHUB_OUTPUT as string, "utf8");
    expect(output).toMatch(/^babel-score<<(\S+)\n33\n\1$/m);
    expect(output).toContain("badge<<");
    expect(output).toContain("img.shields.io/badge/");
    expect(output).toMatch(/last-run\.json/);
    const summary = await readFile(env.GITHUB_STEP_SUMMARY as string, "utf8");
    expect(summary).toContain("**Babel Score: 33/100**");
  });

  it("fails with an annotation below min-score", async () => {
    const { env } = await actionEnv({ "min-score": "50" });
    stdout.mockClear();
    expect(await runAction({ runner: runner(), env })).toBe(1);
    expect(stdout.mock.calls.join("")).toContain(
      "::error title=skillbabel::Babel Score 33 is below the minimum of 50.",
    );
  });

  it("fails with an annotation when a language is below min-activation", async () => {
    const { env } = await actionEnv({ "min-activation": "50" });
    stdout.mockClear();
    expect(await runAction({ runner: runner(), env })).toBe(1);
    expect(stdout.mock.calls.join("")).toContain(
      // Workflow commands escape % as %25; GitHub shows it as %.
      "::error title=skillbabel::Activation is below the minimum of 50%25 in Spanish (33%25).",
    );
  });

  it("masks credentials and passes them to Claude Code", async () => {
    const { env } = await actionEnv({ "anthropic-api-key": "sk-ant-secret" });
    stdout.mockClear();
    await runAction({ runner: runner(), env });
    expect(stdout.mock.calls.join("")).toContain("::add-mask::sk-ant-secret");
    expect(env.ANTHROPIC_API_KEY).toBe("sk-ant-secret");
  });

  it("requires credentials on GitHub", async () => {
    const { env } = await actionEnv({});
    env.GITHUB_ACTIONS = "true";
    await expect(runAction({ runner: runner(), env })).rejects.toThrow(/no credentials/);
  });

  it("validates numeric inputs", async () => {
    const { env } = await actionEnv({ trials: "zero" });
    await expect(runAction({ runner: runner(), env })).rejects.toThrow(/trials input/);
  });

  it("installs Claude Code when it is missing", async () => {
    const { env } = await actionEnv({ "claude-code-version": "2.1.331" });
    env.PATH = "";
    const install = vi.fn(async () => {
      throw new Error("stop after install");
    });
    await expect(runAction({ env, install })).rejects.toThrow(/stop after install/);
    expect(install).toHaveBeenCalledWith("2.1.331");
  });
});
