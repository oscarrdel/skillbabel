import { writeFile } from "node:fs/promises";
import path from "node:path";
import pc from "picocolors";
import { checkGates, type Gates } from "../gates.js";
import {
  type Comparison,
  renderComparisonMarkdown,
  renderComparisonTerminal,
} from "../report/compare.js";
import { renderMarkdownReport } from "../report/markdown.js";
import type { Report } from "../report/report.js";
import { renderTerminalReport } from "../report/terminal.js";
import { ALL_AGENTS, createRunner, RUNNERS } from "../runners/index.js";
import type { AgentRunner } from "../runners/types.js";
import { countRuns } from "../suite.js";
import { LAST_RUN_ALL_FILE, lastRunPath, stateDir, writeJson } from "../testsFile.js";
import { confirm, displayPath, log } from "../util/cli.js";
import { errorMessage, UserError } from "../util/errors.js";
import { VERSION } from "../version.js";
import {
  loadRunContext,
  loadSuite,
  prepareRunner,
  type RunContext,
  type RunOptions,
  runReport,
  sessionsLabel,
} from "./run.js";
import { ensureStateGitignore } from "./state.js";

export interface TestOptions extends RunOptions {
  yes?: boolean;
  json?: boolean;
  markdown?: string;
  minScore?: number;
  /** Minimum activation (percent) every language must reach. */
  minActivation?: number;
  verbose?: boolean;
}

export interface TestDeps {
  runner?: AgentRunner;
  /** Agents for `--agent all`; defaults to every registered runner. */
  runners?: AgentRunner[];
  color?: boolean;
  /** Where the report goes; defaults to stdout. */
  write?: (text: string) => void;
}

function gatesFrom(options: TestOptions): Gates {
  return {
    ...(options.minScore !== undefined ? { minScore: options.minScore } : {}),
    ...(options.minActivation !== undefined ? { minActivation: options.minActivation } : {}),
  };
}

async function confirmRuns(detail: string, options: TestOptions): Promise<boolean> {
  if (options.yes) return true;
  const ok = await confirm(`This will start ${detail}. Continue?`);
  if (!ok) log.info("Cancelled.");
  return ok;
}

/** Runs the suite and prints the report. Returns the process exit code. */
export async function testCommand(
  dir: string,
  options: TestOptions,
  deps: TestDeps = {},
): Promise<number> {
  if (options.agent === ALL_AGENTS && !deps.runner) return compareAgents(dir, options, deps);

  const write = deps.write ?? ((text: string) => process.stdout.write(text));
  const context = await loadRunContext(dir, options, deps.runner);
  const { skill, cases, runner } = context;
  const total = countRuns(cases, options.trials);
  const detail = `${sessionsLabel(total, runner)} (${cases.length} prompts × ${options.trials} trial${options.trials === 1 ? "" : "s"}, ${options.concurrency} at a time)`;
  if (!(await confirmRuns(detail, options))) return 0;

  const report = await runReport(context, options);
  await writeJson(lastRunPath(skill.dir), report);
  await ensureStateGitignore(skill.dir);
  if (options.markdown) {
    await writeFile(options.markdown, renderMarkdownReport(report), "utf8");
    log.info(pc.dim(`Markdown report written to ${displayPath(options.markdown)}`));
  }
  if (options.json) {
    write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    write(
      renderTerminalReport(report, {
        verbose: options.verbose ?? false,
        ...(deps.color === undefined ? {} : { color: deps.color }),
      }),
    );
  }

  const failures = checkGates(report.summary, gatesFrom(options));
  for (const failure of failures) log.error(failure);
  return failures.length > 0 ? 1 : 0;
}

/** `--agent all`: runs the same prompts against every installed agent and compares them. */
async function compareAgents(dir: string, options: TestOptions, deps: TestDeps): Promise<number> {
  const write = deps.write ?? ((text: string) => process.stdout.write(text));
  const suite = await loadSuite(dir, options);
  const candidates = deps.runners ?? Object.keys(RUNNERS).map(createRunner);
  const ready: RunContext[] = [];
  const skipped: Comparison["skipped"] = [];
  for (const runner of candidates) {
    try {
      ready.push({ ...suite, ...(await prepareRunner(runner)) });
    } catch (error) {
      const reason = errorMessage(error);
      skipped.push({ id: runner.id, name: runner.displayName, reason });
      log.warn(`Skipping ${runner.displayName}: ${reason}`);
    }
  }
  if (ready.length === 0) throw new UserError("None of the agents could run.");

  const perAgent = countRuns(suite.cases, options.trials);
  const total = perAgent * ready.length;
  const names = ready.map((c) => c.runner.displayName).join(", ");
  const detail = `${pc.bold(String(total))} agent sessions (${suite.cases.length} prompts × ${options.trials} trial${options.trials === 1 ? "" : "s"} × ${ready.length} agents: ${names})`;
  if (!(await confirmRuns(detail, options))) return 0;

  const reports: Report[] = [];
  for (const context of ready) {
    log.info(pc.dim(`${context.runner.displayName}…`));
    try {
      reports.push(await runReport(context, options, undefined, context.runner.displayName));
    } catch (error) {
      // One agent failing (for example, a usage limit) should not throw away the others.
      const reason = errorMessage(error);
      skipped.push({ id: context.runner.id, name: context.runner.displayName, reason });
      log.warn(`${context.runner.displayName} stopped: ${reason}`);
    }
  }
  if (reports.length === 0) throw new UserError("Every agent failed; see the messages above.");

  const comparison: Comparison = {
    tool: { name: "skillbabel", version: VERSION },
    skill: { name: suite.skill.name, description: suite.skill.description },
    startedAt: reports[0]?.startedAt ?? new Date().toISOString(),
    agents: reports,
    skipped,
  };
  await writeJson(path.join(stateDir(suite.skill.dir), LAST_RUN_ALL_FILE), comparison);
  await ensureStateGitignore(suite.skill.dir);
  if (options.markdown) {
    await writeFile(options.markdown, renderComparisonMarkdown(comparison), "utf8");
    log.info(pc.dim(`Markdown report written to ${displayPath(options.markdown)}`));
  }
  if (options.json) write(`${JSON.stringify(comparison, null, 2)}\n`);
  else {
    write(
      renderComparisonTerminal(comparison, deps.color === undefined ? {} : { color: deps.color }),
    );
  }

  const failures = reports.flatMap((report) =>
    checkGates(report.summary, gatesFrom(options)).map((f) => `${report.agent.name}: ${f}`),
  );
  for (const failure of failures) log.error(failure);
  return failures.length > 0 ? 1 : 0;
}
