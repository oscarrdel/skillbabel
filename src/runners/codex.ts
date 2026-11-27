import path from "node:path";
import { execa } from "execa";
import { createSandbox } from "../sandbox.js";
import { log } from "../util/cli.js";
import { UserError } from "../util/errors.js";
import { findExecutable } from "../util/which.js";
import { parseJsonLine, runStreaming, StreamDetector, tail, toRunResult } from "./stream.js";
import type { AgentRunner, RunnerInfo, RunRequest, RunResult } from "./types.js";

/** Where Codex looks for project skills (it scans `.agents/skills` from the cwd upward). */
export const CODEX_SKILLS_DIR = ".agents/skills";

/** Errors that will repeat on every run, so the suite should stop. */
const FATAL_ERROR =
  /usage limit|rate limit|quota|log ?in|logged in|sign in|unauthori[sz]ed|authenticat|api key/i;

export interface CodexSkillEntry {
  name: string;
  /** Absolute path of the skill root (`rN` in Codex's prompt). */
  root: string;
  /** Absolute path of the SKILL.md. */
  file: string;
}

/**
 * Parses the skills section of `codex debug prompt-input` (the model-visible prompt as JSON).
 * Format seen in Codex CLI 0.169:
 *   ### Skill roots
 *   - `r0` = `/home/me/.agents/skills`
 *   ### Available skills
 *   - name: description (file: r0/name/SKILL.md)
 */
export function parseCodexSkillList(promptInput: string): CodexSkillEntry[] | undefined {
  let items: unknown;
  try {
    items = JSON.parse(promptInput);
  } catch {
    return undefined;
  }
  if (!Array.isArray(items)) return undefined;
  const texts = items.flatMap((item) => {
    const content = (item as { content?: unknown }).content;
    return Array.isArray(content)
      ? content.map((c) => (typeof c?.text === "string" ? (c.text as string) : ""))
      : [];
  });
  const section = texts.find((text) => text.includes("### Skill roots"));
  if (!section) return undefined;
  const roots = new Map<string, string>();
  const entries: CodexSkillEntry[] = [];
  for (const line of section.split(/\r?\n/)) {
    const root = /^- `(r\d+)` = `(.+)`\s*$/.exec(line);
    if (root?.[1] && root[2]) {
      roots.set(root[1], root[2]);
      continue;
    }
    const entry = /^- (\S+): .*\(file: (r\d+)\/(.+?)\)\s*$/.exec(line);
    const rootPath = entry?.[2] ? roots.get(entry[2]) : undefined;
    if (entry?.[1] && entry[3] && rootPath) {
      entries.push({ name: entry[1], root: rootPath, file: path.join(rootPath, entry[3]) });
    }
  }
  return entries;
}

function normalizePath(value: string): string {
  return path.resolve(value).replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

/** Codex's bundled skills ship with every install, so they stay (like Claude's built-ins). */
function isSystemRoot(root: string): boolean {
  return normalizePath(root).endsWith("/.codex/skills/.system");
}

/**
 * SKILL.md paths to disable so a run only sees the skill under test plus Codex's system skills.
 * Disabling by exact path (not by name) keeps the sandboxed skill even when the user has a
 * global skill with the same name.
 */
export function skillsToDisable(entries: CodexSkillEntry[], sandboxSkillsDir: string): string[] {
  const sandbox = normalizePath(sandboxSkillsDir);
  return entries
    .filter((e) => normalizePath(e.root) !== sandbox && !isSystemRoot(e.root))
    .map((e) => e.file);
}

function tomlString(value: string): string {
  // Literal strings need no escaping (Windows backslashes stay as they are).
  if (!value.includes("'")) return `'${value}'`;
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** Arguments for a headless, read-only Codex run. The prompt goes on stdin (`-`). */
export function buildCodexArgs(options: { model?: string; disabledSkillFiles?: string[] } = {}) {
  const args = [
    "exec",
    "--json",
    "--ephemeral",
    "--skip-git-repo-check",
    // Skips config.toml (MCP servers, model, profiles); sign-in still comes from CODEX_HOME.
    "--ignore-user-config",
    "--sandbox",
    "read-only",
  ];
  const disabled = options.disabledSkillFiles ?? [];
  if (disabled.length > 0) {
    const entries = disabled.map((file) => `{path=${tomlString(file)},enabled=false}`);
    args.push("-c", `skills.config=[${entries.join(",")}]`);
  }
  if (options.model) args.push("--model", options.model);
  args.push("-");
  return args;
}

/** Name of the skill whose SKILL.md a shell command reads, if any. */
export function skillReadBy(command: string): string | undefined {
  const match = /([^\s"'`\\/]+)[\\/]+SKILL\.md\b/i.exec(command);
  return match?.[1];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `text` names the skill as a whole token (not as part of a longer identifier). */
export function mentionsSkill(text: string, skillName: string): boolean {
  return new RegExp(`(^|[^\\w-])${escapeRegExp(skillName)}([^\\w-]|$)`, "i").test(text);
}

/**
 * Consumes `codex exec --json` events. Codex lists skills with their SKILL.md path and the model
 * opens the file itself. Two signals count as activation:
 * - a command that reads `<skill>/SKILL.md` (Linux and macOS, where read-only commands run);
 * - a reply that names the skill. Codex's instructions tell the model to announce a skill the
 *   first time it decides to use it, and on Windows the read-only sandbox blocks every command,
 *   so the announcement is the only visible signal there.
 */
export class CodexStreamDetector extends StreamDetector {
  constructor(
    skillName: string,
    /** Other skills visible to the model, to attribute their announcements. */
    private readonly otherSkillNames: readonly string[] = [],
    maxToolCalls?: number,
  ) {
    super(skillName, maxToolCalls);
  }

  push(line: string): boolean {
    const event = parseJsonLine(line);
    if (!event) return false;
    const type = event.type;

    if (type === "item.started" || type === "item.updated" || type === "item.completed") {
      const item = (event.item ?? {}) as Record<string, unknown>;
      if (item.type === "agent_message" && typeof item.text === "string") {
        if (mentionsSkill(item.text, this.skillName)) return this.activate("announced in reply");
        const other = this.otherSkillNames.find((name) => mentionsSkill(item.text as string, name));
        return other ? this.otherSkill(other) : false;
      }
      if (item.type === "command_execution" && typeof item.command === "string") {
        const skill = skillReadBy(item.command);
        if (skill) {
          return skill.toLowerCase() === this.skillName.toLowerCase()
            ? this.activate("Read SKILL.md")
            : this.otherSkill(skill);
        }
      }
      const isTool = ["command_execution", "mcp_tool_call", "web_search", "file_change"].includes(
        String(item.type),
      );
      return type === "item.started" && isTool ? this.toolCall() : false;
    }

    if (type === "turn.completed") {
      this.finished = true;
      return true;
    }

    if (type === "error" || type === "turn.failed") {
      const error = event.error as { message?: unknown } | undefined;
      const message = String(event.message ?? error?.message ?? "unknown error");
      if (FATAL_ERROR.test(message)) this.fatalError = `Codex: ${message}`;
      else this.agentError = `agent error: ${tail(message)}`;
      return type === "turn.failed" || Boolean(this.fatalError);
    }
    return false;
  }
}

export interface CodexRunnerOptions {
  command?: string;
  /** Arguments placed before skillbabel's own (useful to run a fake agent in tests). */
  commandArgs?: string[];
}

interface Isolation {
  disabled: string[];
  /** Skills that stay visible besides the one under test (Codex's system skills). */
  others: string[];
  /** False when Codex's skill list did not include the skill under test. */
  loaded: boolean;
}

export class CodexRunner implements AgentRunner {
  readonly id = "codex";
  readonly displayName = "Codex CLI";
  readonly experimental = true;
  private readonly command: string;
  private readonly commandArgs: string[];
  private isolation?: Promise<Isolation>;

  constructor(options: CodexRunnerOptions = {}) {
    this.command = options.command ?? "codex";
    this.commandArgs = options.commandArgs ?? [];
  }

  async check(): Promise<RunnerInfo> {
    if (!(await findExecutable(this.command))) {
      throw new UserError(
        "Codex CLI (`codex`) was not found on your PATH.",
        "Install it (npm install -g @openai/codex) and sign in with `codex login`.",
      );
    }
    const result = await execa(this.command, [...this.commandArgs, "--version"], {
      reject: false,
      timeout: 30_000,
      windowsHide: true,
    });
    if (result.failed) {
      throw new UserError(
        `\`codex --version\` failed: ${tail(result.stderr || result.message || "")}`,
      );
    }
    return { version: /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? result.stdout.trim() };
  }

  /**
   * Reads the skills Codex would show the model in this sandbox (`codex debug prompt-input`
   * makes no model call), and lists every user, admin and plugin skill to disable.
   */
  private async discover(sandboxRoot: string, skillName: string): Promise<Isolation> {
    const result = await execa(this.command, [...this.commandArgs, "debug", "prompt-input", "hi"], {
      cwd: sandboxRoot,
      reject: false,
      timeout: 60_000,
      windowsHide: true,
    });
    const entries = result.failed ? undefined : parseCodexSkillList(result.stdout);
    const skillsDir = path.join(sandboxRoot, CODEX_SKILLS_DIR);
    if (!entries) {
      log.warn(
        "Could not read Codex's skill list, so your global skills stay enabled during the runs.",
      );
      return { disabled: [], others: [], loaded: true };
    }
    const loaded = entries.some(
      (e) => e.name === skillName && normalizePath(e.root) === normalizePath(skillsDir),
    );
    const disabled = skillsToDisable(entries, skillsDir);
    const others = entries
      .filter((e) => !disabled.includes(e.file) && e.name !== skillName)
      .map((e) => e.name);
    return { disabled, others, loaded };
  }

  async run(request: RunRequest): Promise<RunResult> {
    const started = performance.now();
    const sandbox = await createSandbox(request.skill, CODEX_SKILLS_DIR);
    try {
      this.isolation ??= this.discover(sandbox.root, request.skill.name);
      const isolation = await this.isolation;
      if (!isolation.loaded) {
        return {
          activated: false,
          otherSkills: [],
          durationMs: Math.round(performance.now() - started),
          fatal: true,
          error: `Codex did not load the skill "${request.skill.name}" from .agents/skills. Check its SKILL.md frontmatter.`,
        };
      }
      const detector = new CodexStreamDetector(request.skill.name, isolation.others);
      const outcome = await runStreaming(
        {
          command: this.command,
          args: [
            ...this.commandArgs,
            ...buildCodexArgs({
              disabledSkillFiles: isolation.disabled,
              ...(request.model ? { model: request.model } : {}),
            }),
          ],
          cwd: sandbox.root,
          input: request.prompt,
          timeoutMs: request.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
        },
        (line) => detector.push(line),
      );
      return toRunResult(detector, outcome, {
        agent: "codex",
        command: this.command,
        timeoutMs: request.timeoutMs,
        durationMs: Math.round(performance.now() - started),
      });
    } finally {
      await sandbox.dispose();
    }
  }
}
