import { execa } from "execa";
import { createSandbox } from "../sandbox.js";
import { UserError } from "../util/errors.js";
import { findExecutable } from "../util/which.js";
import {
  isSkillFileOf,
  MAX_TOOL_CALLS_WITHOUT_SKILL,
  parseJsonLine,
  runStreaming,
  StreamDetector,
  tail,
  toRunResult,
} from "./stream.js";
import type { AgentRunner, RunnerInfo, RunRequest, RunResult } from "./types.js";

export { MAX_TOOL_CALLS_WITHOUT_SKILL };

/** Where Claude Code looks for project skills, relative to the working directory. */
export const CLAUDE_SKILLS_DIR = ".claude/skills";

/** Read-only tools the agent may use without asking. Skill is the one we watch. */
export const CLAUDE_ALLOWED_TOOLS = ["Skill", "Read", "Glob", "Grep"];

/**
 * Tools removed from the session: anything that writes files, runs commands, reaches the
 * network, schedules work or spawns other agents. `--permission-mode dontAsk` also denies any
 * other tool that would need approval, so this list is a second line of defense.
 */
export const CLAUDE_BLOCKED_TOOLS = [
  "Bash",
  "PowerShell",
  "Monitor",
  "Write",
  "Edit",
  "NotebookEdit",
  "Task",
  "Agent",
  "WebFetch",
  "WebSearch",
  "EnterWorktree",
  "ExitWorktree",
  "CronCreate",
  "CronDelete",
  "RemoteTrigger",
  "ScheduleWakeup",
  "PushNotification",
  "SendMessage",
  "DesignSync",
];

export interface ClaudeRunnerOptions {
  /** Executable to spawn. Defaults to `claude` on PATH. */
  command?: string;
  /** Arguments placed before skillbabel's own (useful to run a fake agent in tests). */
  commandArgs?: string[];
}

/** Arguments for a headless, isolated, read-only Claude Code session. The prompt goes on stdin. */
export function buildClaudeTestArgs(model?: string): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    // Only load project settings and skills: ignores ~/.claude/skills and user-enabled plugins.
    "--setting-sources",
    "project",
    "--strict-mcp-config",
    // Every run has a different sandbox path; keeping it out of the system prompt lets
    // sessions share the prompt cache (measured: ~22% cheaper per run).
    "--exclude-dynamic-system-prompt-sections",
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    CLAUDE_ALLOWED_TOOLS.join(","),
    "--disallowedTools",
    CLAUDE_BLOCKED_TOOLS.join(","),
  ];
  if (model) args.push("--model", model);
  return args;
}

function normalizeSkillName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim().replace(/^\//, "").split(/\s+/)[0];
  return name || undefined;
}

interface ResultEvent {
  isError: boolean;
  subtype?: string;
  message?: string;
  costUsd?: number;
}

/**
 * Consumes Claude Code's `--output-format stream-json` lines and decides when a run is over.
 *
 * Activation is either a `Skill` tool call naming the skill, or a `Read` of its SKILL.md.
 * Event shapes were taken from real runs of Claude Code 2.1 (see test/fixtures).
 */
export class ClaudeStreamDetector extends StreamDetector {
  /** Skills Claude Code loaded for the session, from the `system/init` event. */
  availableSkills?: string[];
  /** True when the init event shows the skill was not loaded at all. */
  skillMissing = false;
  result?: ResultEvent;

  push(line: string): boolean {
    const event = parseJsonLine(line);
    if (!event) return false;

    if (event.type === "system" && event.subtype === "init") {
      if (Array.isArray(event.skills)) {
        this.availableSkills = event.skills.filter((s): s is string => typeof s === "string");
        if (!this.availableSkills.includes(this.skillName)) {
          this.skillMissing = true;
          this.fatalError = `Claude Code did not load the skill "${this.skillName}" (it is missing from the session's skill list). Check its SKILL.md frontmatter.`;
          return true;
        }
      }
      return false;
    }

    if (event.type === "assistant") {
      const message = event.message as { content?: unknown } | undefined;
      const content = Array.isArray(message?.content) ? message.content : [];
      for (const block of content as Array<Record<string, unknown>>) {
        if (block?.type !== "tool_use") continue;
        const input = (block.input ?? {}) as Record<string, unknown>;
        if (block.name === "Skill") {
          const invoked = normalizeSkillName(input.skill ?? input.command ?? input.name);
          if (invoked === this.skillName) return this.activate("Skill tool");
          if (invoked) return this.otherSkill(invoked);
          return true;
        }
        if (block.name === "Read" && isSkillFileOf(input.file_path, this.skillName)) {
          return this.activate("Read SKILL.md");
        }
        if (this.toolCall()) return true;
      }
      return false;
    }

    if (event.type === "result") {
      const isError = event.is_error === true;
      this.result = {
        isError,
        ...(typeof event.subtype === "string" ? { subtype: event.subtype } : {}),
        ...(typeof event.total_cost_usd === "number" ? { costUsd: event.total_cost_usd } : {}),
        ...(isError && typeof event.result === "string" ? { message: event.result } : {}),
      };
      if (this.result.costUsd !== undefined) this.costUsd = this.result.costUsd;
      if (isError) {
        this.agentError = `agent error (${this.result.subtype ?? "unknown"}): ${tail(this.result.message ?? "")}`;
      } else {
        this.finished = true;
      }
      return true;
    }

    return false;
  }
}

export class ClaudeRunner implements AgentRunner {
  readonly id = "claude";
  readonly displayName = "Claude Code";
  private readonly command: string;
  private readonly commandArgs: string[];

  constructor(options: ClaudeRunnerOptions = {}) {
    this.command = options.command ?? "claude";
    this.commandArgs = options.commandArgs ?? [];
  }

  async check(): Promise<RunnerInfo> {
    if (!(await findExecutable(this.command))) {
      throw new UserError(
        "Claude Code (`claude`) was not found on your PATH.",
        "Install Claude Code and sign in by running `claude` once, then try again.",
      );
    }
    const result = await execa(this.command, [...this.commandArgs, "--version"], {
      reject: false,
      timeout: 30_000,
      windowsHide: true,
    });
    if (result.failed) {
      throw new UserError(
        `\`claude --version\` failed: ${tail(result.stderr || result.message || "")}`,
      );
    }
    const version = /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? result.stdout.trim();
    return { version };
  }

  async run(request: RunRequest): Promise<RunResult> {
    const started = performance.now();
    const sandbox = await createSandbox(request.skill, CLAUDE_SKILLS_DIR);
    try {
      const detector = new ClaudeStreamDetector(request.skill.name);
      const outcome = await runStreaming(
        {
          command: this.command,
          args: [...this.commandArgs, ...buildClaudeTestArgs(request.model)],
          cwd: sandbox.root,
          input: request.prompt,
          timeoutMs: request.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
        },
        (line) => detector.push(line),
      );
      return toRunResult(detector, outcome, {
        agent: "claude",
        command: "claude",
        timeoutMs: request.timeoutMs,
        durationMs: Math.round(performance.now() - started),
      });
    } finally {
      await sandbox.dispose();
    }
  }
}
