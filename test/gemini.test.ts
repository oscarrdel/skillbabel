import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildGeminiArgs,
  findUserGeminiSkills,
  GeminiRunner,
  GeminiStreamDetector,
} from "../src/runners/gemini.js";
import { makeSkillDir, tempDir } from "./helpers.js";

const event = (e: Record<string, unknown>) => JSON.stringify({ timestamp: "t", ...e });

async function writeSkill(dir: string, name: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: d\n---\n`);
}

describe("buildGeminiArgs", () => {
  it("runs headless, read-only, trusted and without extensions", () => {
    expect(buildGeminiArgs("gemini-2.5-flash")).toEqual([
      "--output-format",
      "stream-json",
      "--approval-mode",
      "plan",
      "--skip-trust",
      "--extensions",
      "none",
      "--model",
      "gemini-2.5-flash",
    ]);
  });
});

describe("GeminiStreamDetector", () => {
  it("detects activate_skill for our skill, case-insensitively", () => {
    const detector = new GeminiStreamDetector("commit-helper");
    const stop = detector.push(
      event({
        type: "tool_use",
        tool_name: "activate_skill",
        tool_id: "1",
        parameters: { name: "Commit-Helper" },
      }),
    );
    expect(stop).toBe(true);
    expect(detector).toMatchObject({ activated: true, evidence: "activate_skill tool" });
  });

  it("records another skill", () => {
    const detector = new GeminiStreamDetector("commit-helper");
    detector.push(
      event({ type: "tool_use", tool_name: "activate_skill", parameters: { name: "pdf" } }),
    );
    expect(detector.otherSkills).toEqual(["pdf"]);
  });

  it("detects a read of SKILL.md", () => {
    const detector = new GeminiStreamDetector("commit-helper");
    detector.push(
      event({
        type: "tool_use",
        tool_name: "read_file",
        parameters: { file_path: "/w/.gemini/skills/commit-helper/SKILL.md" },
      }),
    );
    expect(detector.evidence).toBe("Read SKILL.md");
  });

  it("reads success and error results", () => {
    const ok = new GeminiStreamDetector("x");
    expect(ok.push(event({ type: "result", status: "success" }))).toBe(true);
    expect(ok.finished).toBe(true);

    const failed = new GeminiStreamDetector("x");
    failed.push(
      event({ type: "result", status: "error", error: { type: "api", message: "quota" } }),
    );
    expect(failed.agentError).toMatch(/quota/);
  });
});

describe("findUserGeminiSkills", () => {
  it("finds skills one level deep in ~/.gemini/skills and ~/.agents/skills", async () => {
    const home = await tempDir();
    await writeSkill(path.join(home, ".gemini", "skills", "a"), "Alpha");
    await writeSkill(path.join(home, ".agents", "skills", "b"), "beta");
    await writeSkill(path.join(home, ".agents", "skills", "synced", "x", "c"), "too-deep");
    expect(await findUserGeminiSkills(home)).toEqual(["alpha", "beta"]);
  });

  it("returns nothing when the folders do not exist", async () => {
    expect(await findUserGeminiSkills(await tempDir())).toEqual([]);
  });
});

describe("GeminiRunner with a fake gemini", () => {
  const FAKE = fileURLToPath(new URL("./fixtures/fake-gemini.mjs", import.meta.url));
  let logFile: string;
  let home: string;
  let skillDir: string;

  beforeEach(async () => {
    logFile = path.join(await tempDir(), "gemini-log.json");
    process.env.FAKE_GEMINI_LOG = logFile;
    home = await tempDir();
    await writeSkill(path.join(home, ".agents", "skills", "pdf"), "pdf");
    await writeSkill(path.join(home, ".gemini", "skills", "commit-helper"), "commit-helper");
    skillDir = await makeSkillDir();
  });
  afterEach(() => {
    delete process.env.FAKE_GEMINI_LOG;
  });

  const runner = () =>
    new GeminiRunner({ command: process.execPath, commandArgs: [FAKE], homeDir: home });
  const request = (prompt: string) => ({
    prompt,
    skill: { name: "commit-helper", dir: skillDir },
    timeoutMs: 15_000,
  });

  it("detects activation and disables the user's other skills in workspace settings", async () => {
    const result = await runner().run(request("ACTIVATE"));
    expect(result).toMatchObject({ activated: true, evidence: "activate_skill tool" });
    expect(result.durationMs).toBeLessThan(10_000);
    const log = JSON.parse(await readFile(logFile, "utf8"));
    expect(log.prompt).toBe("ACTIVATE");
    expect(log.installed).toEqual(["commit-helper"]);
    // Same-name user skills are shadowed by the workspace copy, so only "pdf" is disabled.
    expect(log.settings).toEqual({ skills: { disabled: ["pdf"] } });
  });

  it("records other skills and normal non-activations", async () => {
    const r = runner();
    expect(await r.run(request("OTHER"))).toMatchObject({ activated: false, otherSkills: ["pdf"] });
    const result = await r.run(request("how do I undo a commit?"));
    expect(result).toMatchObject({ activated: false });
    expect(result.error).toBeUndefined();
  });

  it("treats a missing sign-in as fatal", async () => {
    const result = await runner().run(request("NO_AUTH"));
    expect(result).toMatchObject({ fatal: true });
    expect(result.error).toMatch(/not signed in/);
  });
});
