import pc from "picocolors";
import { parseLangList } from "../langs.js";
import { type Report, toReportCases } from "../report/report.js";
import { ALL_AGENTS, createRunner } from "../runners/index.js";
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

/** The skill and the prompts to run, independent of the agent. */
export interface Suite {
  skill: Skill;
  cases: TestCase[];
  langOrder: string[];
}

export interface RunContext extends Suite {
  runner: AgentRunner;
  info: RunnerInfo;
}

/** Loads the skill and its tests, applies --langs, and checks the agent is available. */
export async function loadRunContext(
  dir: string,
  options: RunOptions,
  runner?: AgentRunner,
): Promise<RunContext> {
  if (options.agent === ALL_AGENTS && !runner) {
    throw new UserError("This command works with one agent at a time; pick one with --agent.");
  }
  const suite = await loadSuite(dir, options);
  return { ...suite, ...(await prepareRunner(runner ?? createRunner(options.agent))) };
}

/** Checks the agent is installed and warns when its support is experimental. */
export async function prepareRunner(
  runner: AgentRunner,
): Promise<Pick<RunContext, "runner" | "info">> {
  const info = await runner.check();
  if (runner.experimental) {
    log.warn(
      `${runner.displayName} support is experimental: activation detection may miss some cases.`,
    );
  }
  return { runner, info };
}

/** Loads the skill and its tests and applies --langs. */
export async function loadSuite(dir: string, options: Pick<RunOptions, "langs">): Promise<Suite> {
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
  return { skill, cases, langOrder };
}

export interface RunVariant {
  /** Description being measured (recorded in the report). */
  description: string;
  /** Full SKILL.md to install instead of the file on disk. */
  skillMd?: string;
}

/**
 * Resolves `--model` for one agent. A plain value applies to every agent; `agent=model` pairs
 * (comma-separated) pick a model per agent, e.g. `claude=haiku,codex=gpt-5-mini`.
 */
export function modelFor(model: string | undefined, agentId: string): string | undefined {
  if (!model) return undefined;
  if (!model.includes("=")) return model;
  for (const pair of model.split(",")) {
    const [agent, value] = pair.split("=").map((part) => part.trim());
    if (agent === agentId && value) return value;
  }
  return undefined;
}

/** Runs every case against the agent and builds the report. */
export async function runReport(
  context: RunContext,
  options: RunOptions,
  variant: RunVariant = { description: context.skill.description },
  label = "Running",
): Promise<Report> {
  const { skill, runner, info, cases, langOrder } = context;
  const model = modelFor(options.model, runner.id);
  const total = countRuns(cases, options.trials);
  const startedAt = new Date();
  const clock = performance.now();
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
      ...(model ? { model } : {}),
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
      model: model ?? null,
      experimental: runner.experimental ?? false,
    },
    startedAt: startedAt.toISOString(),
    durationMs: Math.round(performance.now() - clock),
    trials: options.trials,
    summary: summarize(results, langOrder),
    cases: toReportCases(results),
  };
}

export function sessionsLabel(count: number, runner: AgentRunner): string {
  return `${pc.bold(String(count))} ${runner.displayName} session${count === 1 ? "" : "s"}`;
}
