import type { AgentRunner, RunnerInfo, RunRequest, RunResult } from "./types.js";

export type MockBehavior = (
  request: RunRequest,
) => Partial<RunResult> | Promise<Partial<RunResult>>;

/**
 * A scripted runner for unit tests and demos. `behavior` decides each run's outcome;
 * by default the skill never activates.
 */
export class MockRunner implements AgentRunner {
  readonly id: string;
  readonly displayName: string;
  readonly experimental: boolean;
  readonly calls: RunRequest[] = [];

  constructor(
    private readonly behavior: MockBehavior = () => ({}),
    private readonly version = "0.0.0",
    identity: { id?: string; displayName?: string; experimental?: boolean } = {},
  ) {
    this.id = identity.id ?? "mock";
    this.displayName = identity.displayName ?? "Mock agent";
    this.experimental = identity.experimental ?? false;
  }

  async check(): Promise<RunnerInfo> {
    return { version: this.version };
  }

  async run(request: RunRequest): Promise<RunResult> {
    this.calls.push(request);
    const result = await this.behavior(request);
    return { activated: false, otherSkills: [], durationMs: 0, ...result };
  }
}

/** Behavior that activates the skill when the prompt matches `pattern`. */
export function activateWhen(pattern: RegExp): MockBehavior {
  return (request) => {
    const activated = pattern.test(request.prompt);
    return activated ? { activated, evidence: "mock" } : { activated };
  };
}
