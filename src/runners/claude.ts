import { createInterface } from "node:readline";
import { execa } from "execa";
import { createSandbox } from "../sandbox.js";
import { UserError } from "../util/errors.js";
import { findExecutable } from "../util/which.js";
import type { AgentRunner, RunnerInfo, RunRequest, RunResult } from "./types.js";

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

/**
 * Stop a run after this many tool calls without the skill. Claude Code invokes skills before
 * other work, so a run that has already used several tools is not going to activate it.
 */
export const MAX_TOOL_CALLS_WITHOUT_SKILL = 4;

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

function isSkillFileOf(filePath: unknown, skillName: string): boolean {
  if (typeof filePath !== "string") return false;
  const normalized = filePath.replaceAll("\\", "/").toLowerCase();
  return normalized.endsWith(`/${skillName.toLowerCase()}/skill.md`);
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
export class ClaudeStreamDetector {
  activated = false;
  evidence?: string;
  readonly otherSkills: string[] = [];
  /** Skills Claude Code loaded for the session, from the `system/init` event. */
  availableSkills?: string[];
  /** True when the init event shows the skill was not loaded at all. */
  skillMissing = false;
  toolCallsWithoutSkill = 0;
  result?: ResultEvent;

  constructor(
    private readonly skillName: string,
    private readonly maxToolCalls = MAX_TOOL_CALLS_WITHOUT_SKILL,
  ) {}

  /** Feeds one stdout line. Returns true once the outcome is known and the agent can be stopped. */
  push(line: string): boolean {
    let event: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed === null || typeof parsed !== "object") return false;
      event = parsed as Record<string, unknown>;
    } catch {
      return false;
    }

    if (event.type === "system" && event.subtype === "init") {
      if (Array.isArray(event.skills)) {
        this.availableSkills = event.skills.filter((s): s is string => typeof s === "string");
        if (!this.availableSkills.includes(this.skillName)) {
          this.skillMissing = true;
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
          if (invoked === this.skillName) {
            this.activated = true;
            this.evidence = "Skill tool";
          } else if (invoked) {
            this.otherSkills.push(invoked);
          }
          // Either our skill or another one took over: the outcome is decided.
          return true;
        }
        if (block.name === "Read" && isSkillFileOf(input.file_path, this.skillName)) {
          this.activated = true;
          this.evidence = "Read SKILL.md";
          return true;
        }
        this.toolCallsWithoutSkill += 1;
        if (this.toolCallsWithoutSkill >= this.maxToolCalls) return true;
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
      return true;
    }

    return false;
  }
}

function tail(text: string, max = 300): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed;
}

function isNotFound(error: unknown): boolean {
  return (error as { code?: string } | undefined)?.code === "ENOENT";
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
    const started = Date.now();
    const sandbox = await createSandbox(request.skill, CLAUDE_SKILLS_DIR);
    try {
      const detector = new ClaudeStreamDetector(request.skill.name);
      const subprocess = execa(
        this.command,
        [...this.commandArgs, ...buildClaudeTestArgs(request.model)],
        {
          cwd: sandbox.root,
          input: request.prompt,
          reject: false,
          timeout: request.timeoutMs,
          forceKillAfterDelay: 3_000,
          windowsHide: true,
          ...(request.signal ? { cancelSignal: request.signal } : {}),
        },
      );

      let stoppedEarly = false;
      if (subprocess.stdout) {
        const lines = createInterface({
          input: subprocess.stdout,
          crlfDelay: Number.POSITIVE_INFINITY,
        });
        lines.on("line", (line) => {
          if (stoppedEarly) return;
          if (detector.push(line)) {
            stoppedEarly = true;
            subprocess.kill();
          }
        });
      }
      const outcome = await subprocess;
      const durationMs = Date.now() - started;
      const base = {
        otherSkills: detector.otherSkills,
        durationMs,
        ...(detector.result?.costUsd !== undefined ? { costUsd: detector.result.costUsd } : {}),
      };

      if (detector.activated) {
        return {
          ...base,
          activated: true,
          ...(detector.evidence ? { evidence: detector.evidence } : {}),
        };
      }
      if (detector.skillMissing) {
        return {
          ...base,
          activated: false,
          fatal: true,
          error: `Claude Code did not load the skill "${request.skill.name}" (it is missing from the session's skill list). Check its SKILL.md frontmatter.`,
        };
      }
      if (isNotFound(outcome) || isNotFound(outcome.cause)) {
        return { ...base, activated: false, fatal: true, error: "`claude` was not found on PATH." };
      }
      if (outcome.isCanceled) {
        return { ...base, activated: false, error: "canceled" };
      }
      if (outcome.timedOut) {
        return {
          ...base,
          activated: false,
          timedOut: true,
          error: `timed out after ${Math.round(request.timeoutMs / 1000)}s`,
        };
      }
      if (detector.result) {
        if (detector.result.isError) {
          return {
            ...base,
            activated: false,
            error: `agent error (${detector.result.subtype ?? "unknown"}): ${tail(detector.result.message ?? outcome.stderr)}`,
          };
        }
        return { ...base, activated: false };
      }
      if (stoppedEarly) return { ...base, activated: false };
      return {
        ...base,
        activated: false,
        error: `claude exited with code ${outcome.exitCode ?? "?"} before finishing: ${tail(outcome.stderr || outcome.stdout || outcome.message || "")}`,
      };
    } finally {
      await sandbox.dispose();
    }
  }
}
