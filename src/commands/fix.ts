import { readFile, writeFile } from "node:fs/promises";
import pc from "picocolors";
import { type FixRequest, type PreviousAttempt, writeCandidate } from "../fix/candidate.js";
import { englishRate, failingLanguages, judgeCandidate } from "../fix/judge.js";
import { renderFixResult } from "../fix/render.js";
import {
  deleteProposal,
  proposalContext,
  readMatchingProposal,
  readReusableLastRun,
  writeProposal,
} from "../fix/state.js";
import { BASELINE_LANG } from "../langs.js";
import { percent, type Report } from "../report/report.js";
import { claudeJsonGenerator, type JsonGenerator } from "../runners/claudeJson.js";
import type { AgentRunner } from "../runners/types.js";
import { replaceDescription, type Skill, splitFrontmatter } from "../skill.js";
import { countRuns } from "../suite.js";
import { lastRunPath, writeJson } from "../testsFile.js";
import { confirm, displayPath, log } from "../util/cli.js";
import { errorMessage, UserError } from "../util/errors.js";
import { loadRunContext, type RunOptions, runReport, sessionsLabel } from "./run.js";
import { ensureStateGitignore } from "./state.js";

export const MAX_FIX_ATTEMPTS = 3;

export interface FixOptions extends RunOptions {
  /** Candidate descriptions to test, at most MAX_FIX_ATTEMPTS. */
  attempts: number;
  /** Model Claude Code uses to write descriptions. */
  writerModel?: string;
  write?: boolean;
  fresh?: boolean;
  yes?: boolean;
  verbose?: boolean;
}

export interface FixDeps {
  runner?: AgentRunner;
  generate?: JsonGenerator;
  color?: boolean;
  /** Where the result goes; defaults to stdout. */
  write?: (text: string) => void;
}

function babel(report: Report | { summary: Report["summary"] }): string {
  return report.summary.babel.score === null ? "n/a" : String(report.summary.babel.score);
}

/** The command that applies the saved proposal: same flags, so the proposal still matches. */
function applyCommand(dir: string, options: FixOptions): string {
  const flags = [`skillbabel fix ${displayPath(dir)}`];
  if (options.agent !== "claude") flags.push(`--agent ${options.agent}`);
  if (options.langs) flags.push(`--langs ${options.langs}`);
  if (options.trials !== 1) flags.push(`--trials ${options.trials}`);
  if (options.model) flags.push(`--model ${options.model}`);
  flags.push("--write");
  return flags.join(" ");
}

/** Writes the new description into SKILL.md, refusing if the file changed in the meantime. */
async function applyDescription(skill: Skill, description: string, report: Report, color: boolean) {
  const raw = await readFile(skill.file, "utf8");
  if (splitFrontmatter(raw).frontmatter.description !== skill.description) {
    throw new UserError(
      `${displayPath(skill.file)} changed while skillbabel was running.`,
      "Run fix again.",
    );
  }
  await writeFile(skill.file, replaceDescription(raw, description), "utf8");
  await writeJson(lastRunPath(skill.dir), report);
  await deleteProposal(skill.dir);
  const c = pc.createColors(color);
  log.info(
    `${c.green("Updated")} ${displayPath(skill.file)}. ${c.dim("last-run.json now holds the scores of the new description.")}`,
  );
}

/**
 * Rewrites the skill description so it activates in more languages. Returns the exit code:
 * 0 when a better description was found (or nothing needed fixing), 1 when none passed.
 */
export async function fixCommand(
  dir: string,
  options: FixOptions,
  deps: FixDeps = {},
): Promise<number> {
  const out = deps.write ?? ((text: string) => process.stdout.write(text));
  const color = deps.color ?? pc.isColorSupported;
  const c = pc.createColors(color);
  const attempts = Math.min(Math.max(1, options.attempts), MAX_FIX_ATTEMPTS);

  const context = await loadRunContext(dir, options, deps.runner);
  const { skill, cases, runner, langOrder } = context;
  if (!langOrder.includes(BASELINE_LANG)) {
    throw new UserError(
      "fix needs English (en) in the tests: the other languages are compared against it.",
    );
  }
  if (langOrder.length < 2) {
    throw new UserError("fix needs at least one language besides English.");
  }

  // A dry run saved an accepted description earlier: show or apply it without new runs.
  if (!options.fresh) {
    const proposal = await readMatchingProposal(context, options);
    if (proposal) {
      log.info(
        c.dim(
          `Showing the proposal saved on ${proposal.createdAt.slice(0, 16).replace("T", " ")}. Pass --fresh to look for a new one.`,
        ),
      );
      out(
        renderFixResult({
          before: proposal.baseDescription,
          after: proposal.description,
          rationale: proposal.rationale,
          beforeSummary: proposal.before,
          afterSummary: proposal.report.summary,
          color,
        }),
      );
      if (options.write)
        await applyDescription(skill, proposal.description, proposal.report, color);
      else
        log.info(`\nSKILL.md was not changed. To apply it:\n  ${applyCommand(skill.dir, options)}`);
      return 0;
    }
  }

  const perRun = countRuns(cases, options.trials);
  let baseline = options.fresh ? undefined : await readReusableLastRun(context, options);
  if (!options.yes) {
    const maxRuns = (baseline ? 0 : perRun) + attempts * perRun;
    const parts = [
      ...(baseline ? [] : [`${perRun} to measure the current description`]),
      `up to ${attempts} × ${perRun} to test new ones`,
    ].join(", ");
    const ok = await confirm(
      `This will start up to ${sessionsLabel(maxRuns, runner)} (${parts}) and ask Claude Code to write up to ${attempts} descriptions. Continue?`,
    );
    if (!ok) {
      log.info("Cancelled.");
      return 0;
    }
  }

  if (baseline) {
    log.info(
      c.dim(
        `Using the last run (${baseline.startedAt.slice(0, 16).replace("T", " ")}) as the baseline: Babel Score ${babel(baseline)}.`,
      ),
    );
  } else {
    log.info("Measuring the current description…");
    baseline = await runReport(context, options, undefined, "Baseline");
    await writeJson(lastRunPath(skill.dir), baseline);
    await ensureStateGitignore(skill.dir);
    log.info(c.dim(`Baseline: Babel Score ${babel(baseline)}.`));
  }

  const english = englishRate(baseline.summary);
  if (english === null) {
    throw new UserError("Every English run failed, so there is no baseline to compare against.");
  }
  if (english === 0) {
    throw new UserError(
      "The skill never activated in English.",
      "fix keeps the English description as the core, so improve it first: say clearly what the skill does and when to use it.",
    );
  }
  const targets = failingLanguages(baseline.summary);
  if (targets.length === 0) {
    log.info(
      c.green("Every language already activates on all its positive prompts. Nothing to fix."),
    );
    return 0;
  }
  log.info(
    `Languages to improve: ${targets.map((t) => `${t.lang} ${percent(t.activationRate)}`).join(", ")}`,
  );

  const generate = deps.generate ?? claudeJsonGenerator();
  const previous: PreviousAttempt[] = [];
  let writerCost = 0;
  let accepted: { description: string; rationale: string; report: Report } | undefined;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const label = `Attempt ${attempt}/${attempts}`;
    log.info(`${label}: writing a new description…`);
    const request: FixRequest = { skill, baseline, targets, previous };
    let candidate: Awaited<ReturnType<typeof writeCandidate>>;
    try {
      candidate = await writeCandidate(request, generate, options.writerModel);
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError(`${label}: ${errorMessage(error)}`);
    }
    writerCost += candidate.costUsd;
    if (options.verbose) log.info(c.dim(`  ${candidate.description}`));

    const report = await runReport(
      context,
      options,
      {
        description: candidate.description,
        skillMd: replaceDescription(skill.raw, candidate.description),
      },
      `${label}: testing`,
    );
    const verdict = judgeCandidate(baseline.summary, report.summary);
    const scores = `Babel Score ${babel(baseline)} → ${babel(report)}`;
    if (verdict.accepted) {
      log.info(`${label}: ${c.green("accepted")} · ${scores}`);
      accepted = { description: candidate.description, rationale: candidate.rationale, report };
      break;
    }
    log.info(`${label}: ${c.yellow("rejected")} · ${scores} · ${verdict.reasons.join("; ")}`);
    previous.push({
      description: candidate.description,
      reasons: verdict.reasons,
      summary: report.summary,
    });
  }
  if (writerCost > 0) {
    log.info(c.dim(`Cost reported for writing descriptions: $${writerCost.toFixed(3)}.`));
  }

  if (!accepted) {
    log.warn(`No description passed after ${attempts} attempt(s). SKILL.md was not changed.`);
    log.info(
      c.dim(
        "Results vary between runs: --trials 2 or more reduces noise. Ambiguous prompts in tests.json can also hold the score down.",
      ),
    );
    return 1;
  }

  out(
    renderFixResult({
      before: skill.description,
      after: accepted.description,
      rationale: accepted.rationale,
      beforeSummary: baseline.summary,
      afterSummary: accepted.report.summary,
      color,
    }),
  );
  if (options.write) {
    await applyDescription(skill, accepted.description, accepted.report, color);
  } else {
    await writeProposal(skill.dir, {
      version: 1,
      createdAt: new Date().toISOString(),
      baseDescription: skill.description,
      description: accepted.description,
      rationale: accepted.rationale,
      context: proposalContext(context, options),
      before: baseline.summary,
      report: accepted.report,
    });
    await ensureStateGitignore(skill.dir);
    log.info(
      `\nDry run: SKILL.md was not changed. The proposal is saved, so applying it costs nothing:\n  ${applyCommand(skill.dir, options)}`,
    );
  }
  return 0;
}
