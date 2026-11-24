import pc from "picocolors";
import { parseLangList } from "../langs.js";
import { type Report, toReportCases } from "../report/report.js";
import { createRunner } from "../runners/index.js";
import type { AgentRunner, RunnerInfo } from "../runners/types.js";
import { summarize } from "../score.js";
import { loadSkill, type Skill } from "../skill.js";
import { countRuns, runSuite } from "../suite.js";
import { orderedLanguages, readTestsFile, type TestCase } from "../testsFile.js";
import { createProgress, displayPath, log } from "../util/cli.js";
import { UserError } from "../util/errors.js";
import { VERSION } from "../version.js";

/** Options shared by every command that runs prompts against an agent. */
export interface RunOptions {
  agent: string;
  langs?: string;
  trials: number;
  concurrency: number;
  /** Per-run timeout in seconds. */
  timeout: number;
  model?: string;
}

export interface RunContext {
  skill: Skill;
  cases: TestCase[];
  langOrder: string[];
  runner: AgentRunner;
  info: RunnerInfo;
}

/** Loads the skill and its tests, applies --langs, and checks the agent is available. */
export async function loadRunContext(
  dir: string,
  options: RunOptions,
  runner?: AgentRunner,
): Promise<RunContext> {
  const skill = await loadSkill(dir);
  for (const warning of skill.warnings) log.warn(warning);

  const tests = await readTestsFile(skill.dir);
  if (tests.skill !== skill.name) {
    log.warn(
      `tests.json was written for "${tests.skill}", but the skill is now named "${skill.name}".`,
    );
  }
  let cases = tests.cases;
  let langOrder = orderedLanguages(tests);
  if (options.langs) {
    const wanted = parseLangList(options.langs);
    const missing = wanted.filter((lang) => !langOrder.includes(lang));
    if (missing.length > 0) {
      throw new UserError(
        `tests.json has no prompts for: ${missing.join(", ")}.`,
        `Regenerate with: skillbabel init ${displayPath(skill.dir)} --force --langs ${[...langOrder, ...missing].join(",")}`,
      );
    }
    cases = cases.filter((testCase) => wanted.includes(testCase.lang));
    langOrder = wanted;
  }

  const agent = runner ?? createRunner(options.agent);
  const info = await agent.check();
  if (agent.experimental) {
    log.warn(
      `${agent.displayName} support is experimental: activation detection may miss some cases.`,
    );
  }
  return { skill, cases, langOrder, runner: agent, info };
}

export interface RunVariant {
  /** Description being measured (recorded in the report). */
  description: string;
  /** Full SKILL.md to install instead of the file on disk. */
  skillMd?: string;
}

/** Runs every case against the agent and builds the report. */
export async function runReport(
  context: RunContext,
  options: RunOptions,
  variant: RunVariant = { description: context.skill.description },
  label = "Running",
): Promise<Report> {
  const { skill, runner, info, cases, langOrder } = context;
  const total = countRuns(cases, options.trials);
  const startedAt = new Date();
  const progress = createProgress();
  let activated = 0;
  let errors = 0;
  progress.update(pc.dim(`${label} 0/${total}…`));
  let results: Awaited<ReturnType<typeof runSuite>>;
  try {
    results = await runSuite({
      runner,
      skill: {
        name: skill.name,
        dir: skill.dir,
        ...(variant.skillMd !== undefined ? { skillMd: variant.skillMd } : {}),
      },
      cases,
      trials: options.trials,
      concurrency: options.concurrency,
      timeoutMs: options.timeout * 1000,
      ...(options.model ? { model: options.model } : {}),
      onProgress: ({ done, result }) => {
        if (result.error) errors += 1;
        else if (result.activated) activated += 1;
        progress.update(
          pc.dim(
            `${label} ${done}/${total} · ${activated} activated${errors ? ` · ${errors} errors` : ""}`,
          ),
        );
      },
    });
  } finally {
    progress.done();
  }

  return {
    tool: { name: "skillbabel", version: VERSION },
    skill: { name: skill.name, description: variant.description },
    agent: {
      id: runner.id,
      name: runner.displayName,
      version: info.version,
      model: options.model ?? null,
      experimental: runner.experimental ?? false,
    },
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    trials: options.trials,
    summary: summarize(results, langOrder),
    cases: toReportCases(results),
  };
}

export function sessionsLabel(count: number, runner: AgentRunner): string {
  return `${pc.bold(String(count))} ${runner.displayName} session${count === 1 ? "" : "s"}`;
}
