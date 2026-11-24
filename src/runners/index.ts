import { UserError } from "../util/errors.js";
import { ClaudeRunner } from "./claude.js";
import { CodexRunner } from "./codex.js";
import { GeminiRunner } from "./gemini.js";
import type { AgentRunner } from "./types.js";

/** Agents selectable with `--agent`. Add new runners here. */
export const RUNNERS: Record<string, () => AgentRunner> = {
  claude: () => new ClaudeRunner(),
  codex: () => new CodexRunner(),
  gemini: () => new GeminiRunner(),
};

/** `--agent all` runs every registered agent and compares them. */
export const ALL_AGENTS = "all";

export function createRunner(id: string): AgentRunner {
  const factory = RUNNERS[id];
  if (!factory) {
    throw new UserError(
      `Unknown agent "${id}".`,
      `Available agents: ${Object.keys(RUNNERS).join(", ")}.`,
    );
  }
  return factory();
}
