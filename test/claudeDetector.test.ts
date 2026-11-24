import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClaudeTestArgs, ClaudeStreamDetector } from "../src/runners/claude.js";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter(Boolean);

/** Feeds lines until the detector says stop; returns how many lines it consumed. */
function feed(detector: ClaudeStreamDetector, lines: string[]): number {
  for (const [index, line] of lines.entries()) if (detector.push(line)) return index + 1;
  return lines.length;
}

const init = (skills: string[]) => JSON.stringify({ type: "system", subtype: "init", skills });
const toolUse = (name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t", name, input }] },
  });

describe("ClaudeStreamDetector on real Claude Code output", () => {
  it("detects the Skill tool call and stops right there", () => {
    const lines = fixture("claude-activated.jsonl");
    const detector = new ClaudeStreamDetector("commit-helper");
    const consumed = feed(detector, lines);
    expect(detector.activated).toBe(true);
    expect(detector.evidence).toBe("Skill tool");
    expect(detector.availableSkills).toContain("commit-helper");
    // Stops at the tool_use event, long before the end of the stream.
    expect(consumed).toBeLessThan(lines.length / 2);
  });

  it("detects activation from a Japanese prompt", () => {
    const detector = new ClaudeStreamDetector("commit-helper");
    feed(detector, fixture("claude-activated-ja.jsonl"));
    expect(detector.activated).toBe(true);
  });

  it("does not activate a different skill name", () => {
    const detector = new ClaudeStreamDetector("other-skill");
    feed(detector, fixture("claude-activated.jsonl"));
    expect(detector.activated).toBe(false);
    expect(detector.skillMissing).toBe(true);
  });
});

describe("ClaudeStreamDetector", () => {
  it("records another skill taking over", () => {
    const detector = new ClaudeStreamDetector("commit-helper");
    feed(detector, [init(["commit-helper", "debug"]), toolUse("Skill", { skill: "debug" })]);
    expect(detector.activated).toBe(false);
    expect(detector.otherSkills).toEqual(["debug"]);
  });

  it("counts a Read of SKILL.md as activation, with Windows paths", () => {
    const detector = new ClaudeStreamDetector("commit-helper");
    const stopped = detector.push(
      toolUse("Read", { file_path: "C:\\tmp\\sb\\.claude\\skills\\commit-helper\\SKILL.md" }),
    );
    expect(stopped).toBe(true);
    expect(detector.evidence).toBe("Read SKILL.md");
  });

  it("ignores reads of other files", () => {
    const detector = new ClaudeStreamDetector("commit-helper");
    expect(detector.push(toolUse("Read", { file_path: "/repo/src/index.ts" }))).toBe(false);
    expect(detector.activated).toBe(false);
  });

  it("accepts legacy `command` input and a leading slash", () => {
    const detector = new ClaudeStreamDetector("commit-helper");
    detector.push(toolUse("Skill", { command: "/commit-helper" }));
    expect(detector.activated).toBe(true);
  });

  it("gives up after several tool calls without the skill", () => {
    const detector = new ClaudeStreamDetector("commit-helper", 3);
    const lines = Array.from({ length: 10 }, (_, i) => toolUse("Glob", { pattern: `${i}` }));
    expect(feed(detector, lines)).toBe(3);
    expect(detector.activated).toBe(false);
  });

  it("reads the final result, cost and errors", () => {
    const ok = new ClaudeStreamDetector("x");
    ok.push(
      JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0.02 }),
    );
    expect(ok.result).toEqual({ isError: false, subtype: "success", costUsd: 0.02 });

    const failed = new ClaudeStreamDetector("x");
    failed.push(
      JSON.stringify({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        result: "overloaded",
      }),
    );
    expect(failed.result).toMatchObject({ isError: true, message: "overloaded" });
  });

  it("ignores lines that are not JSON", () => {
    const detector = new ClaudeStreamDetector("x");
    expect(detector.push("warning: something")).toBe(false);
    expect(detector.push("")).toBe(false);
  });
});

describe("buildClaudeTestArgs", () => {
  it("isolates the session and blocks write and exec tools", () => {
    const args = buildClaudeTestArgs("haiku");
    expect(args).toContain("-p");
    expect(args.join(" ")).toContain("--output-format stream-json");
    expect(args.join(" ")).toContain("--setting-sources project");
    expect(args.join(" ")).toContain("--permission-mode dontAsk");
    expect(args).toContain("--exclude-dynamic-system-prompt-sections");
    const blocked = args[args.indexOf("--disallowedTools") + 1]?.split(",");
    expect(blocked).toEqual(expect.arrayContaining(["Bash", "Write", "Edit", "PowerShell"]));
    expect(args.slice(-2)).toEqual(["--model", "haiku"]);
  });

  it("omits --model when not given", () => {
    expect(buildClaudeTestArgs()).not.toContain("--model");
  });
});
