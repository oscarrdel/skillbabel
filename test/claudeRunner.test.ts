import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeRunner } from "../src/runners/claude.js";
import type { RunRequest } from "../src/runners/types.js";
import { makeSkillDir, tempDir } from "./helpers.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const runner = new ClaudeRunner({ command: process.execPath, commandArgs: [FAKE] });

let logFile: string;
let skillDir: string;

beforeEach(async () => {
  logFile = path.join(await tempDir(), "fake-log.json");
  process.env.FAKE_CLAUDE_LOG = logFile;
  skillDir = await makeSkillDir();
});

afterEach(() => {
  delete process.env.FAKE_CLAUDE_LOG;
});

const request = (prompt: string, extra: Partial<RunRequest> = {}): RunRequest => ({
  prompt,
  skill: { name: "commit-helper", dir: skillDir },
  timeoutMs: 15_000,
  ...extra,
});

describe("ClaudeRunner with a fake claude", () => {
  it("reports the version", async () => {
    expect(await runner.check()).toEqual({ version: "9.9.9" });
  });

  it("detects activation and stops the agent early", async () => {
    const result = await runner.run(request("ACTIVATE please"));
    expect(result).toMatchObject({ activated: true, evidence: "Skill tool", otherSkills: [] });
    // The fake hangs for 60s after activating; we must have killed it.
    expect(result.durationMs).toBeLessThan(10_000);
  });

  it("sends the prompt on stdin and installs only the skill in the sandbox", async () => {
    await mkdir(path.join(skillDir, ".skillbabel"), { recursive: true });
    await writeFile(path.join(skillDir, ".skillbabel", "tests.json"), "{}");
    await writeFile(path.join(skillDir, "reference.md"), "extra file");
    await runner.run(request("¿me escribes el commit? ACTIVATE"));
    const log = JSON.parse(await readFile(logFile, "utf8"));
    expect(log.prompt).toBe("¿me escribes el commit? ACTIVATE");
    expect(log.installed).toEqual(["commit-helper"]);
    expect(log.files.sort()).toEqual(["SKILL.md", "reference.md"]);
    expect(log.args).toContain("--setting-sources");
  });

  it("uses an overridden SKILL.md when given", async () => {
    await runner.run(
      request("ACTIVATE", { skill: { name: "commit-helper", dir: skillDir, skillMd: "patched" } }),
    );
    expect(JSON.parse(await readFile(logFile, "utf8")).skillMd).toBe("patched");
  });

  it("detects a Read of SKILL.md", async () => {
    expect(await runner.run(request("READ_SKILL"))).toMatchObject({
      activated: true,
      evidence: "Read SKILL.md",
    });
  });

  it("records another skill", async () => {
    expect(await runner.run(request("OTHER_SKILL"))).toMatchObject({
      activated: false,
      otherSkills: ["debug"],
    });
  });

  it("reports a normal non-activation with its cost", async () => {
    const result = await runner.run(request("how do I squash commits?"));
    expect(result).toMatchObject({ activated: false, costUsd: 0.0125 });
    expect(result.error).toBeUndefined();
  });

  it("stops a session that keeps exploring without the skill", async () => {
    const result = await runner.run(request("EXPLORE"));
    expect(result.activated).toBe(false);
    expect(result.error).toBeUndefined();
    expect(result.durationMs).toBeLessThan(10_000);
  });

  it("times out", async () => {
    const result = await runner.run(request("HANG", { timeoutMs: 1_500 }));
    expect(result).toMatchObject({ activated: false, timedOut: true });
    expect(result.error).toMatch(/timed out/);
  });

  it("marks a skill that Claude Code did not load as fatal", async () => {
    const result = await runner.run(request("NOT_LOADED"));
    expect(result.fatal).toBe(true);
    expect(result.error).toMatch(/did not load the skill/);
  });

  it("surfaces crashes and API errors", async () => {
    expect((await runner.run(request("CRASH"))).error).toMatch(
      /exited with code 1.*Invalid API key/,
    );
    expect((await runner.run(request("API_ERROR"))).error).toMatch(/agent error.*Overloaded/);
  });

  it("explains when claude is missing", async () => {
    const missing = new ClaudeRunner({ command: "definitely-not-a-real-claude-binary" });
    await expect(missing.check()).rejects.toThrow(/not found on your PATH/);
  });
});
