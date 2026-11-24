import { writeFile } from "node:fs/promises";
import pc from "picocolors";
import { checkGates } from "../gates.js";
import { renderMarkdownReport } from "../report/markdown.js";
import { renderTerminalReport } from "../report/terminal.js";
import type { AgentRunner } from "../runners/types.js";
import { countRuns } from "../suite.js";
import { lastRunPath, writeJson } from "../testsFile.js";
import { confirm, displayPath, log } from "../util/cli.js";
import { loadRunContext, type RunOptions, runReport, sessionsLabel } from "./run.js";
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
  const context = await loadRunContext(dir, options, deps.runner);
  const { skill, cases, runner } = context;

  if (!options.yes) {
    const total = countRuns(cases, options.trials);
    const ok = await confirm(
      `This will start ${sessionsLabel(total, runner)} (${cases.length} prompts × ${options.trials} trial${options.trials === 1 ? "" : "s"}, ${options.concurrency} at a time). Continue?`,
    );
    if (!ok) {
      log.info("Cancelled.");
      return 0;
    }
  }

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

  const failures = checkGates(report.summary, {
    ...(options.minScore !== undefined ? { minScore: options.minScore } : {}),
    ...(options.minActivation !== undefined ? { minActivation: options.minActivation } : {}),
  });
  for (const failure of failures) log.error(failure);
  return failures.length > 0 ? 1 : 0;
}
