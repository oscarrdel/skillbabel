import { readFile, rm } from "node:fs/promises";
import { modelFor, type RunContext, type RunOptions } from "../commands/run.js";
import type { Report } from "../report/report.js";
import type { Summary } from "../score.js";
import { fixProposalPath, lastRunPath, writeJson } from "../testsFile.js";

/** An accepted candidate saved by a dry run, so `fix --write` can apply it without re-running. */
export interface FixProposal {
  version: 1;
  createdAt: string;
  /** The description the proposal was made for; the proposal is stale if SKILL.md changed. */
  baseDescription: string;
  description: string;
  rationale: string;
  context: ProposalContext;
  /** Scores of the base description. */
  before: Summary;
  /** Full run of the proposed description. */
  report: Report;
}

export interface ProposalContext {
  agent: string;
  model: string | null;
  langs: string[];
  trials: number;
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function proposalContext(context: RunContext, options: RunOptions): ProposalContext {
  return {
    agent: context.runner.id,
    model: modelFor(options.model, context.runner.id) ?? null,
    langs: context.langOrder,
    trials: options.trials,
  };
}

function sameContext(a: ProposalContext, b: ProposalContext): boolean {
  return (
    a.agent === b.agent &&
    a.model === b.model &&
    a.trials === b.trials &&
    a.langs.join(",") === b.langs.join(",")
  );
}

export async function readProposal(skillDir: string): Promise<FixProposal | undefined> {
  const data = (await readJson(fixProposalPath(skillDir))) as Partial<FixProposal> | undefined;
  if (data?.version !== 1 || typeof data.description !== "string" || !data.report || !data.before) {
    return undefined;
  }
  return data as FixProposal;
}

/** The saved proposal, if it was made for this exact description, agent, model and test set. */
export async function readMatchingProposal(
  context: RunContext,
  options: RunOptions,
): Promise<FixProposal | undefined> {
  const proposal = await readProposal(context.skill.dir);
  if (!proposal?.context) return undefined;
  if (proposal.baseDescription !== context.skill.description) return undefined;
  if (!sameContext(proposal.context, proposalContext(context, options))) return undefined;
  return proposal;
}

export async function writeProposal(skillDir: string, proposal: FixProposal): Promise<void> {
  await writeJson(fixProposalPath(skillDir), proposal);
}

export async function deleteProposal(skillDir: string): Promise<void> {
  await rm(fixProposalPath(skillDir), { force: true });
}

/**
 * The last `test` run, if it measured the current description with the same agent, model,
 * trials and prompts. Reusing it saves one full run.
 */
export async function readReusableLastRun(
  context: RunContext,
  options: RunOptions,
): Promise<Report | undefined> {
  const report = (await readJson(lastRunPath(context.skill.dir))) as Report | undefined;
  if (!report?.summary || !Array.isArray(report.cases)) return undefined;
  if (report.skill?.description !== context.skill.description) return undefined;
  if (report.agent?.id !== context.runner.id) return undefined;
  if ((report.agent.model ?? null) !== (modelFor(options.model, context.runner.id) ?? null)) {
    return undefined;
  }
  if (report.trials !== options.trials) return undefined;
  const key = (c: { id: string; prompt: string }) => `${c.id}\u0000${c.prompt}`;
  const ran = new Set(report.cases.map(key));
  const wanted = context.cases.map(key);
  if (ran.size !== wanted.length || !wanted.every((k) => ran.has(k))) return undefined;
  if (report.summary.languages.map((l) => l.lang).join(",") !== context.langOrder.join(",")) {
    return undefined;
  }
  return report;
}
