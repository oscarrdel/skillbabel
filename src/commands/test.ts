import { writeFile } from "node:fs/promises";
import pc from "picocolors";
import { parseLangList } from "../langs.js";
import { renderMarkdownReport } from "../report/markdown.js";
import type { Report } from "../report/report.js";
import { toReportCases } from "../report/report.js";
import { renderTerminalReport } from "../report/terminal.js";
import { createRunner } from "../runners/index.js";
import type { AgentRunner } from "../runners/types.js";
import { summarize } from "../score.js";
import { loadSkill } from "../skill.js";
import { countRuns, runSuite } from "../suite.js";
import { lastRunPath, orderedLanguages, readTestsFile, writeJson } from "../testsFile.js";
import { confirm, createProgress, displayPath, log } from "../util/cli.js";
import { UserError } from "../util/errors.js";
import { VERSION } from "../version.js";
import { ensureStateGitignore } from "./state.js";

export interface TestOptions {
  agent: string;
  langs?: string;
  trials: number;
  concurrency: number;
  /** Per-run timeout in seconds. */
  timeout: number;
  model?: string;
  yes?: boolean;
  json?: boolean;
  markdown?: string;
  minScore?: number;
  verbose?: boolean;
}

export interface TestDeps {
  runner?: AgentRunner;
  color?: boolean;
  /** Where the report goes; defaults to stdout. */
  write?: (text: string) => void;
}

/** Runs the suite and prints the report. Returns the process exit code. */
export async function testCommand(
  dir: string,
  options: TestOptions,
  deps: TestDeps = {},
): Promise<number> {
  const write = deps.write ?? ((text: string) => process.stdout.write(text));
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

  const runner = deps.runner ?? createRunner(options.agent);
  const info = await runner.check();
  const total = countRuns(cases, options.trials);
  if (runner.experimental) {
    log.warn(
      `${runner.displayName} support is experimental: activation detection may miss some cases.`,
    );
  }
  if (!options.yes) {
    const ok = await confirm(
      `This will start ${pc.bold(String(total))} ${runner.displayName} sessions (${cases.length} prompts × ${options.trials} trial${options.trials === 1 ? "" : "s"}, ${options.concurrency} at a time). Continue?`,
    );
    if (!ok) {
      log.info("Cancelled.");
      return 0;
    }
  }

  const startedAt = new Date();
  const progress = createProgress();
  let activated = 0;
  let errors = 0;
  progress.update(pc.dim(`Running 0/${total}…`));
  let results: Awaited<ReturnType<typeof runSuite>>;
  try {
    results = await runSuite({
      runner,
      skill: { name: skill.name, dir: skill.dir },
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
            `Running ${done}/${total} · ${activated} activated${errors ? ` · ${errors} errors` : ""}`,
          ),
        );
      },
    });
  } finally {
    progress.done();
  }

  const report: Report = {
    tool: { name: "skillbabel", version: VERSION },
    skill: { name: skill.name, description: skill.description },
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

  await writeJson(lastRunPath(skill.dir), report);
  await ensureStateGitignore(skill.dir);
  if (options.markdown) {
    await writeFile(options.markdown, renderMarkdownReport(report), "utf8");
    log.info(pc.dim(`Markdown report written to ${displayPath(options.markdown)}`));
  }
  if (options.json) {
    write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const color = deps.color ?? undefined;
    write(
      renderTerminalReport(report, {
        verbose: options.verbose ?? false,
        ...(color === undefined ? {} : { color }),
      }),
    );
  }

  if (options.minScore !== undefined) {
    const score = report.summary.babel.score;
    if (score === null || score < options.minScore) {
      log.error(
        `Babel Score ${score ?? "n/a"} is below the required --min-score ${options.minScore}.`,
      );
      return 1;
    }
  }
  return 0;
}
