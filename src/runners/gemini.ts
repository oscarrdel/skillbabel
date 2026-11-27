import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { createSandbox } from "../sandbox.js";
import { splitFrontmatter } from "../skill.js";
import { UserError } from "../util/errors.js";
import { findExecutable } from "../util/which.js";
import {
  isSkillFileOf,
  parseJsonLine,
  runStreaming,
  StreamDetector,
  tail,
  toRunResult,
} from "./stream.js";
import type { AgentRunner, RunnerInfo, RunRequest, RunResult } from "./types.js";

/** Workspace skills directory of Gemini CLI. */
export const GEMINI_SKILLS_DIR = ".gemini/skills";

/** Gemini CLI's exit code when no authentication method is configured. */
const EXIT_AUTH = 41;

/** Tool Gemini CLI's model calls to load a skill (`ACTIVATE_SKILL_TOOL_NAME` in its source). */
export const ACTIVATE_SKILL_TOOL = "activate_skill";

/** Arguments for a headless, read-only Gemini CLI run. The prompt goes on stdin. */
export function buildGeminiArgs(model?: string): string[] {
  const args = [
    "--output-format",
    "stream-json",
    // Plan mode is Gemini CLI's read-only mode: no shell commands, no file edits.
    "--approval-mode",
    "plan",
    // Workspace skills only load in trusted folders.
    "--skip-trust",
    // No extensions, so their skills do not compete.
    "--extensions",
    "none",
  ];
  if (model) args.push("--model", model);
  return args;
}

async function skillNameAt(file: string): Promise<string | undefined> {
  try {
    const name = splitFrontmatter(await readFile(file, "utf8")).frontmatter.name;
    return typeof name === "string" ? name.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Names of the user's own skills, found the way Gemini CLI finds them: `SKILL.md` or
 * `*\/SKILL.md` inside `~/.gemini/skills` and `~/.agents/skills`.
 */
export async function findUserGeminiSkills(home = os.homedir()): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of [path.join(home, ".gemini", "skills"), path.join(home, ".agents", "skills")]) {
    const direct = await skillNameAt(path.join(dir, "SKILL.md"));
    if (direct) names.add(direct);
    const children = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const name = await skillNameAt(path.join(dir, child.name, "SKILL.md"));
      if (name) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * Consumes Gemini CLI `--output-format stream-json` events. Field names come from Gemini CLI's
 * source (`packages/core/src/output/types.ts`): tool_use has `tool_name` and `parameters`.
 */
export class GeminiStreamDetector extends StreamDetector {
  push(line: string): boolean {
    const event = parseJsonLine(line);
    if (!event) return false;

    if (event.type === "tool_use") {
      const params = (event.parameters ?? {}) as Record<string, unknown>;
      if (event.tool_name === ACTIVATE_SKILL_TOOL) {
        const name = typeof params.name === "string" ? params.name : "";
        if (name.toLowerCase() === this.skillName.toLowerCase()) {
          return this.activate("activate_skill tool");
        }
        return name ? this.otherSkill(name) : true;
      }
      const file = params.file_path ?? params.absolute_path ?? params.path;
      if (isSkillFileOf(file, this.skillName)) return this.activate("Read SKILL.md");
      return this.toolCall();
    }

    if (event.type === "error" && event.severity === "error") {
      this.agentError = `agent error: ${tail(String(event.message ?? ""))}`;
      return false;
    }

    if (event.type === "result") {
      if (event.status === "success") this.finished = true;
      else {
        const error = event.error as { message?: unknown } | undefined;
        this.agentError = `agent error: ${tail(String(error?.message ?? "unknown error"))}`;
      }
      return true;
    }
    return false;
  }
}

export interface GeminiRunnerOptions {
  command?: string;
  /** Arguments placed before skillbabel's own (useful to run a fake agent in tests). */
  commandArgs?: string[];
  /** Home directory to scan for the user's own skills. */
  homeDir?: string;
}

export class GeminiRunner implements AgentRunner {
  readonly id = "gemini";
  readonly displayName = "Gemini CLI";
  readonly experimental = true;
  private readonly command: string;
  private readonly commandArgs: string[];
  private readonly homeDir: string | undefined;
  private userSkills?: Promise<string[]>;

  constructor(options: GeminiRunnerOptions = {}) {
    this.command = options.command ?? "gemini";
    this.commandArgs = options.commandArgs ?? [];
    this.homeDir = options.homeDir;
  }

  async check(): Promise<RunnerInfo> {
    if (!(await findExecutable(this.command))) {
      throw new UserError(
        "Gemini CLI (`gemini`) was not found on your PATH.",
        "Install it (npm install -g @google/gemini-cli) and set GEMINI_API_KEY or sign in once with `gemini`.",
      );
    }
    const result = await execa(this.command, [...this.commandArgs, "--version"], {
      reject: false,
      timeout: 60_000,
      windowsHide: true,
    });
    if (result.failed) {
      throw new UserError(
        `\`gemini --version\` failed: ${tail(result.stderr || result.message || "")}`,
      );
    }
    return { version: /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? result.stdout.trim() };
  }

  async run(request: RunRequest): Promise<RunResult> {
    const started = performance.now();
    const sandbox = await createSandbox(request.skill, GEMINI_SKILLS_DIR);
    try {
      // Workspace settings disable the user's own skills by name (Gemini CLI's `skills.disabled`).
      this.userSkills ??= findUserGeminiSkills(this.homeDir);
      const disabled = (await this.userSkills).filter(
        (name) => name !== request.skill.name.toLowerCase(),
      );
      if (disabled.length > 0) {
        await mkdir(path.join(sandbox.root, ".gemini"), { recursive: true });
        await writeFile(
          path.join(sandbox.root, ".gemini", "settings.json"),
          `${JSON.stringify({ skills: { disabled } }, null, 2)}\n`,
          "utf8",
        );
      }
      const detector = new GeminiStreamDetector(request.skill.name);
      const outcome = await runStreaming(
        {
          command: this.command,
          args: [...this.commandArgs, ...buildGeminiArgs(request.model)],
          cwd: sandbox.root,
          input: request.prompt,
          timeoutMs: request.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
        },
        (line) => detector.push(line),
      );
      if (!detector.activated && outcome.exitCode === EXIT_AUTH) {
        detector.fatalError = `Gemini CLI is not signed in: ${tail(outcome.stderr)}`;
      }
      return toRunResult(detector, outcome, {
        agent: "gemini",
        command: this.command,
        timeoutMs: request.timeoutMs,
        durationMs: Math.round(performance.now() - started),
      });
    } finally {
      await sandbox.dispose();
    }
  }
}
