import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCodexArgs,
  CodexRunner,
  CodexStreamDetector,
  mentionsSkill,
  parseCodexSkillList,
  skillReadBy,
  skillsToDisable,
} from "../src/runners/codex.js";
import { makeSkillDir, tempDir } from "./helpers.js";

vi.spyOn(process.stderr, "write").mockImplementation(() => true);

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter(Boolean);

function feed(detector: CodexStreamDetector, lines: string[]): number {
  for (const [index, line] of lines.entries()) if (detector.push(line)) return index + 1;
  return lines.length;
}

/** Same structure as `codex debug prompt-input` output in Codex CLI 0.169. */
function promptInput(skillsText: string): string {
  return JSON.stringify([
    { type: "additional_tools", role: "developer", tools: [] },
    {
      type: "message",
      role: "developer",
      content: [{ type: "input_text", text: "# Using skills" }],
    },
    { type: "message", role: "developer", content: [{ type: "input_text", text: skillsText }] },
  ]);
}

const SANDBOX = path.resolve("/tmp/skillbabel-abc/.agents/skills");
const LISTING = promptInput(
  [
    "<skills_instructions>",
    "### Skill roots",
    "- `r0` = `/home/me/.agents/skills`",
    "- `r1` = `/home/me/.codex/skills/.system`",
    "- `r2` = `/home/me/.codex/plugins/cache/openai-bundled`",
    `- \`r3\` = \`${SANDBOX}\``,
    "### Available skills",
    "- skill-creator: Create skills. (file: r1/skill-creator/SKILL.md)",
    "- xlsx: Spreadsheets (any kind). (file: r0/synced/abc/xlsx/SKILL.md)",
    "- computer-use:computer-use: Control apps (file: r2/computer-use/1.0/SKILL.md)",
    "- commit-helper: Global copy. (file: r0/commit-helper/SKILL.md)",
    "- commit-helper: Under test. (file: r3/commit-helper/SKILL.md)",
    "</skills_instructions>",
  ].join("\n"),
);

describe("Codex skill isolation", () => {
  it("parses roots and entries from the prompt-input JSON", () => {
    const entries = parseCodexSkillList(LISTING);
    expect(entries?.map((e) => e.name)).toEqual([
      "skill-creator",
      "xlsx",
      "computer-use:computer-use",
      "commit-helper",
      "commit-helper",
    ]);
    expect(entries?.[1]?.file).toBe(
      path.join("/home/me/.agents/skills", "synced/abc/xlsx/SKILL.md"),
    );
  });

  it("disables user and plugin skills by path, keeping system skills and the sandbox copy", () => {
    const disabled = skillsToDisable(parseCodexSkillList(LISTING) ?? [], SANDBOX);
    expect(disabled).toEqual([
      path.join("/home/me/.agents/skills", "synced/abc/xlsx/SKILL.md"),
      path.join("/home/me/.codex/plugins/cache/openai-bundled", "computer-use/1.0/SKILL.md"),
      // The global skill with the same name goes; the sandbox copy stays.
      path.join("/home/me/.agents/skills", "commit-helper/SKILL.md"),
    ]);
  });

  it("returns undefined for output it does not understand", () => {
    expect(parseCodexSkillList("not json")).toBeUndefined();
    expect(parseCodexSkillList(promptInput("no skills here"))).toBeUndefined();
  });

  it("builds read-only exec args with a TOML skills.config override", () => {
    const args = buildCodexArgs({
      model: "gpt-5-mini",
      disabledSkillFiles: ["C:\\Users\\me\\.agents\\skills\\x\\SKILL.md", "/home/o'neil/SKILL.md"],
    });
    expect(args.slice(0, 8)).toEqual([
      "exec",
      "--json",
      "--ephemeral",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "--sandbox",
      "read-only",
      "-c",
    ]);
    expect(args[8]).toBe(
      `skills.config=[{path='C:\\Users\\me\\.agents\\skills\\x\\SKILL.md',enabled=false},{path="/home/o'neil/SKILL.md",enabled=false}]`,
    );
    expect(args.slice(-3)).toEqual(["--model", "gpt-5-mini", "-"]);
    expect(buildCodexArgs()).not.toContain("-c");
  });
});

describe("CodexStreamDetector", () => {
  it("detects the announcement in real Codex output (Windows blocks the file read)", () => {
    const detector = new CodexStreamDetector("commit-helper");
    const lines = fixture("codex-announced.jsonl");
    expect(feed(detector, lines)).toBe(3);
    expect(detector).toMatchObject({ activated: true, evidence: "announced in reply" });
  });

  it("treats the real usage-limit error as fatal", () => {
    const detector = new CodexStreamDetector("commit-helper");
    feed(detector, fixture("codex-usage-limit.jsonl"));
    expect(detector.activated).toBe(false);
    expect(detector.fatalError).toMatch(/usage limit/);
  });

  it("detects a command that reads SKILL.md", () => {
    const detector = new CodexStreamDetector("commit-helper");
    const line = JSON.stringify({
      type: "item.started",
      item: {
        type: "command_execution",
        command: "sed -n '1,200p' /tmp/x/.agents/skills/commit-helper/SKILL.md",
      },
    });
    expect(detector.push(line)).toBe(true);
    expect(detector.evidence).toBe("Read SKILL.md");
  });

  it("records other skills, by file read or by announcement", () => {
    const read = new CodexStreamDetector("commit-helper");
    read.push(
      JSON.stringify({
        type: "item.started",
        item: {
          type: "command_execution",
          command: "cat ~/.codex/skills/.system/skill-creator/SKILL.md",
        },
      }),
    );
    expect(read.otherSkills).toEqual(["skill-creator"]);

    const announced = new CodexStreamDetector("commit-helper", ["imagegen"]);
    announced.push(
      JSON.stringify({
        type: "item.completed",
        item: { type: "agent_message", text: "Using imagegen." },
      }),
    );
    expect(announced.otherSkills).toEqual(["imagegen"]);
  });

  it("finishes on turn.completed and caps exploration", () => {
    const done = new CodexStreamDetector("commit-helper");
    expect(done.push(JSON.stringify({ type: "turn.completed", usage: {} }))).toBe(true);
    expect(done.finished).toBe(true);

    const busy = new CodexStreamDetector("commit-helper", [], 2);
    const command = (c: string) =>
      JSON.stringify({ type: "item.started", item: { type: "command_execution", command: c } });
    expect(busy.push(command("ls"))).toBe(false);
    expect(busy.push(command("git status"))).toBe(true);
  });

  it("matches skill names as whole tokens only", () => {
    expect(mentionsSkill("Voy a usar la skill `commit-helper`.", "commit-helper")).toBe(true);
    expect(mentionsSkill("$commit-helper を使います", "commit-helper")).toBe(true);
    expect(mentionsSkill("commit-helper-v2 is different", "commit-helper")).toBe(false);
    expect(mentionsSkill("a commit helper", "commit-helper")).toBe(false);
  });

  it("finds which SKILL.md a shell command reads", () => {
    expect(skillReadBy("Get-Content -Raw 'C:\\t\\.agents\\skills\\commit-helper\\SKILL.md'")).toBe(
      "commit-helper",
    );
    expect(skillReadBy('cat "r5/xlsx/SKILL.md"')).toBe("xlsx");
    expect(skillReadBy("rg -n TODO src")).toBeUndefined();
  });
});

describe("CodexRunner with a fake codex", () => {
  const FAKE = fileURLToPath(new URL("./fixtures/fake-codex.mjs", import.meta.url));
  let logFile: string;
  let skillDir: string;

  beforeEach(async () => {
    logFile = path.join(await tempDir(), "codex-log.json");
    process.env.FAKE_CODEX_LOG = logFile;
    skillDir = await makeSkillDir();
  });
  afterEach(() => {
    delete process.env.FAKE_CODEX_LOG;
    delete process.env.FAKE_CODEX_HIDE_SKILL;
  });

  const runner = () => new CodexRunner({ command: process.execPath, commandArgs: [FAKE] });
  const request = (prompt: string) => ({
    prompt,
    skill: { name: "commit-helper", dir: skillDir },
    timeoutMs: 15_000,
  });

  it("reports the version", async () => {
    expect(await runner().check()).toEqual({ version: "9.9.9" });
  });

  it("detects activation, stops early, and disables the global skills by path", async () => {
    const result = await runner().run(request("ANNOUNCE"));
    expect(result).toMatchObject({ activated: true, evidence: "announced in reply" });
    expect(result.durationMs).toBeLessThan(10_000);
    const log = JSON.parse(await readFile(logFile, "utf8"));
    expect(log.prompt).toBe("ANNOUNCE");
    expect(log.installed).toEqual(["commit-helper"]);
    const override = log.args[log.args.indexOf("-c") + 1] as string;
    expect(override).toContain("xlsx");
    expect(override).toContain(path.join("commit-helper", "SKILL.md")); // the global copy
    expect(override).not.toContain(".system");
    expect(override).not.toContain("skillbabel-"); // never the sandbox copy
  });

  it("detects a SKILL.md read and a normal non-activation", async () => {
    const r = runner();
    expect(await r.run(request("READ"))).toMatchObject({
      activated: true,
      evidence: "Read SKILL.md",
    });
    const result = await r.run(request("how do I undo a commit?"));
    expect(result).toMatchObject({ activated: false });
    expect(result.error).toBeUndefined();
  });

  it("stops the suite on a usage limit", async () => {
    const result = await runner().run(request("LIMIT"));
    expect(result).toMatchObject({ activated: false, fatal: true });
    expect(result.error).toMatch(/usage limit/);
  });

  it("is fatal when Codex does not list the skill", async () => {
    process.env.FAKE_CODEX_HIDE_SKILL = "1";
    const result = await runner().run(request("ANNOUNCE"));
    expect(result).toMatchObject({ fatal: true });
    expect(result.error).toMatch(/did not load the skill/);
  });

  it("explains when codex is missing", async () => {
    await expect(new CodexRunner({ command: "no-such-codex-binary" }).check()).rejects.toThrow(
      /not found on your PATH/,
    );
  });
});
