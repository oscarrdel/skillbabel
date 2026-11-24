import { createInterface } from "node:readline";
import { execa } from "execa";
import type { RunResult } from "./types.js";

/** Default cap on tool calls without the skill before a run is considered "not activated". */
export const MAX_TOOL_CALLS_WITHOUT_SKILL = 4;

export interface StreamingProcess {
  command: string;
  args: string[];
  cwd: string;
  /** Sent on stdin (the prompt). */
  input: string;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

export interface StreamingOutcome {
  exitCode?: number;
  timedOut: boolean;
  canceled: boolean;
  notFound: boolean;
  /** True when we stopped the agent because the outcome was already known. */
  stoppedEarly: boolean;
  stdout: string;
  stderr: string;
  message: string;
}

function isNotFound(error: unknown): boolean {
  return (error as { code?: string } | undefined)?.code === "ENOENT";
}

/**
 * Starts an agent CLI, feeds each stdout line to `onLine`, and kills the process as soon as
 * `onLine` returns true.
 */
export async function runStreaming(
  spec: StreamingProcess,
  onLine: (line: string) => boolean,
): Promise<StreamingOutcome> {
  const subprocess = execa(spec.command, spec.args, {
    cwd: spec.cwd,
    input: spec.input,
    reject: false,
    timeout: spec.timeoutMs,
    forceKillAfterDelay: 3_000,
    windowsHide: true,
    ...(spec.env ? { env: spec.env } : {}),
    ...(spec.signal ? { cancelSignal: spec.signal } : {}),
  });
  let stoppedEarly = false;
  if (subprocess.stdout) {
    const lines = createInterface({
      input: subprocess.stdout,
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    lines.on("line", (line) => {
      if (stoppedEarly) return;
      if (onLine(line)) {
        stoppedEarly = true;
        subprocess.kill();
      }
    });
  }
  const result = await subprocess;
  return {
    ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
    timedOut: Boolean(result.timedOut),
    canceled: Boolean(result.isCanceled),
    notFound: isNotFound(result) || isNotFound(result.cause),
    stoppedEarly,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
    message: result.message ?? "",
  };
}

export function tail(text: string, max = 300): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed;
}

/** Parses one JSONL line into an object, or undefined for anything else. */
export function parseJsonLine(line: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** True if a file path points at `<skillName>/SKILL.md`, on any OS. */
export function isSkillFileOf(filePath: unknown, skillName: string): boolean {
  if (typeof filePath !== "string") return false;
  const normalized = filePath.replaceAll("\\", "/").toLowerCase();
  return normalized.endsWith(`/${skillName.toLowerCase()}/skill.md`);
}

/** State shared by every agent's stream detector. */
export abstract class StreamDetector {
  activated = false;
  evidence?: string;
  readonly otherSkills: string[] = [];
  toolCallsWithoutSkill = 0;
  /** An error that will affect every run (not signed in, skill not loaded, usage limit). */
  fatalError?: string;
  /** An error the agent reported for this run only. */
  agentError?: string;
  /** The agent reported that its turn finished normally. */
  finished = false;
  costUsd?: number;

  constructor(
    protected readonly skillName: string,
    private readonly maxToolCalls = MAX_TOOL_CALLS_WITHOUT_SKILL,
  ) {}

  /** Feeds one stdout line. Returns true once the outcome is known and the agent can stop. */
  abstract push(line: string): boolean;

  protected activate(evidence: string): true {
    this.activated = true;
    this.evidence = evidence;
    return true;
  }

  /** Records a skill other than ours; either way the outcome is decided. */
  protected otherSkill(name: string): true {
    if (name.toLowerCase() === this.skillName.toLowerCase()) return this.activate("skill tool");
    this.otherSkills.push(name);
    return true;
  }

  /** Counts a tool call that was not the skill; true when the cap is reached. */
  protected toolCall(): boolean {
    this.toolCallsWithoutSkill += 1;
    return this.toolCallsWithoutSkill >= this.maxToolCalls;
  }
}

/** Turns what the detector saw and how the process ended into a RunResult. */
export function toRunResult(
  detector: StreamDetector,
  outcome: StreamingOutcome,
  options: { agent: string; command: string; timeoutMs: number; durationMs: number },
): RunResult {
  const base = {
    otherSkills: detector.otherSkills,
    durationMs: options.durationMs,
    ...(detector.costUsd !== undefined ? { costUsd: detector.costUsd } : {}),
  };
  if (detector.activated) {
    return {
      ...base,
      activated: true,
      ...(detector.evidence ? { evidence: detector.evidence } : {}),
    };
  }
  if (detector.fatalError)
    return { ...base, activated: false, fatal: true, error: detector.fatalError };
  if (outcome.notFound) {
    return {
      ...base,
      activated: false,
      fatal: true,
      error: `\`${options.command}\` was not found on PATH.`,
    };
  }
  if (outcome.canceled) return { ...base, activated: false, error: "canceled" };
  if (outcome.timedOut) {
    return {
      ...base,
      activated: false,
      timedOut: true,
      error: `timed out after ${Math.round(options.timeoutMs / 1000)}s`,
    };
  }
  if (detector.agentError) return { ...base, activated: false, error: detector.agentError };
  if (detector.finished || outcome.stoppedEarly) return { ...base, activated: false };
  return {
    ...base,
    activated: false,
    error: `${options.agent} exited with code ${outcome.exitCode ?? "?"} before finishing: ${tail(outcome.stderr || outcome.stdout || outcome.message)}`,
  };
}
