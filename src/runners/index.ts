import { UserError } from "../util/errors.js";
import { ClaudeRunner } from "./claude.js";
import type { AgentRunner } from "./types.js";

/** Agents selectable with `--agent`. Add new runners here. */
export const RUNNERS: Record<string, () => AgentRunner> = {
  claude: () => new ClaudeRunner(),
};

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
