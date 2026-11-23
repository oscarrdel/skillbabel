/** The skill as it should be installed in the sandbox for a run. */
export interface SkillUnderTest {
  name: string;
  /** Directory whose contents are copied into the sandbox. */
  dir: string;
  /** If set, written as SKILL.md in the sandbox instead of the original file (used by `fix`). */
  skillMd?: string;
}

export interface RunRequest {
  prompt: string;
  skill: SkillUnderTest;
  timeoutMs: number;
  /** Model override passed to the agent; undefined means the agent's default. */
  model?: string;
  signal?: AbortSignal;
}

export interface RunResult {
  /** True if the agent activated the skill under test. */
  activated: boolean;
  /** How activation was detected, e.g. "Skill tool" or "Read SKILL.md". */
  evidence?: string;
  /** Other skills the agent activated during the run. */
  otherSkills: string[];
  /**
   * Set when the run failed and says nothing about activation. Errored runs are
   * excluded from activation rates and reported separately.
   */
  error?: string;
  /** True when the error affects every run (agent missing, skill not loaded): stop the suite. */
  fatal?: boolean;
  timedOut?: boolean;
  durationMs: number;
  /** Cost reported by the agent. Missing when the run was stopped early. */
  costUsd?: number;
}

export interface RunnerInfo {
  version: string;
}

/**
 * Runs prompts against one coding agent and detects whether a skill activated.
 * Adding support for a new agent means adding one file that implements this interface
 * and registering it in `runners/index.ts`.
 */
export interface AgentRunner {
  /** Identifier used by `--agent`. */
  readonly id: string;
  /** Human-readable name for reports. */
  readonly displayName: string;
  /** True when activation detection for this agent is not fully reliable. */
  readonly experimental?: boolean;
  /** Checks the agent is installed and returns its version. Throws a UserError otherwise. */
  check(): Promise<RunnerInfo>;
  /** Runs one prompt in an isolated sandbox and reports whether the skill activated. */
  run(request: RunRequest): Promise<RunResult>;
}
