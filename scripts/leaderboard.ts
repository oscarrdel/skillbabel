/**
 * Builds LEADERBOARD.md with the Babel Score of skills you choose.
 *
 *   npm run leaderboard -- <skills.json> [--out LEADERBOARD.md] [--agent claude]
 *     [--langs en,es,zh] [--model haiku] [--trials 1] [--concurrency 4] [--init] [--yes]
 *
 * skills.json is a list you write (this script never scrapes marketplaces):
 *
 *   { "skills": [
 *       { "repo": "https://github.com/owner/repo", "path": "skills/pdf", "ref": "main" },
 *       { "path": "../my-skills/commit-helper" }
 *   ] }
 *
 * Every skill is copied to a temporary folder first, so sources are never modified. Skills
 * without a committed .skillbabel/tests.json are skipped unless --init generates prompts.
 */
import { access, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { execa } from "execa";
import pc from "picocolors";
import { initCommand } from "../src/commands/init.js";
import { loadRunContext, type RunOptions, runReport } from "../src/commands/run.js";
import { joinSplitLangs } from "../src/langs.js";
import {
  type LeaderboardEntry,
  type LeaderboardRow,
  parseSkillList,
  renderLeaderboard,
} from "../src/leaderboard.js";
import type { Report } from "../src/report/report.js";
import { loadSkill } from "../src/skill.js";
import { countRuns } from "../src/suite.js";
import { readTestsFile, testsPath } from "../src/testsFile.js";
import { confirm, displayPath, intOption, log } from "../src/util/cli.js";
import { errorMessage, UserError } from "../src/util/errors.js";
import { VERSION } from "../src/version.js";

interface Options extends RunOptions {
  out: string;
  init?: boolean;
  yes?: boolean;
}

interface Prepared {
  row: LeaderboardRow;
  dir?: string;
  runs: number;
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Copies the skill (cloning its repo first if needed) into the workspace. */
async function fetchSkill(
  entry: LeaderboardEntry,
  index: number,
  workspace: string,
  listDir: string,
) {
  let source: string;
  if (entry.repo) {
    const clone = path.join(workspace, `${index}-repo`);
    log.info(pc.dim(`Cloning ${entry.repo}${entry.ref ? ` (${entry.ref})` : ""}…`));
    await execa("git", [
      "clone",
      "--depth",
      "1",
      ...(entry.ref ? ["--branch", entry.ref] : []),
      "--",
      entry.repo,
      clone,
    ]);
    source = path.join(clone, entry.path ?? "");
  } else {
    source = path.resolve(listDir, entry.path ?? "");
  }
  const target = path.join(workspace, String(index), path.basename(source));
  await cp(source, target, {
    recursive: true,
    filter: (src) => !["node_modules", ".git"].includes(path.basename(src)),
  });
  return target;
}

async function prepare(
  entry: LeaderboardEntry,
  index: number,
  workspace: string,
  listDir: string,
  options: Options,
): Promise<Prepared> {
  const fallbackName = entry.name ?? entry.path ?? entry.repo ?? `skill ${index + 1}`;
  try {
    const dir = await fetchSkill(entry, index, workspace, listDir);
    const skill = await loadSkill(dir);
    const name = entry.name ?? skill.name;
    let generatedTests = false;
    if (!(await exists(testsPath(dir)))) {
      if (!options.init) {
        return {
          row: {
            entry,
            name,
            skipped: "no .skillbabel/tests.json (pass --init to generate prompts)",
          },
          runs: 0,
        };
      }
      await initCommand(dir, options.langs ? { langs: options.langs } : {});
      generatedTests = true;
    }
    const tests = await readTestsFile(dir);
    const wanted = options.langs?.split(",").map((l) => l.trim());
    const cases = wanted ? tests.cases.filter((c) => wanted.includes(c.lang)) : tests.cases;
    return { row: { entry, name, generatedTests }, dir, runs: countRuns(cases, options.trials) };
  } catch (error) {
    return { row: { entry, name: fallbackName, skipped: errorMessage(error) }, runs: 0 };
  }
}

async function main(listFile: string, options: Options): Promise<number> {
  const list = parseSkillList(await readFile(listFile, "utf8"));
  const workspace = await mkdtemp(path.join(os.tmpdir(), "skillbabel-leaderboard-"));
  try {
    const prepared: Prepared[] = [];
    for (const [index, entry] of list.entries()) {
      prepared.push(
        await prepare(entry, index, workspace, path.dirname(path.resolve(listFile)), options),
      );
    }
    const runnable = prepared.filter((p) => p.dir);
    const total = runnable.reduce((sum, p) => sum + p.runs, 0);
    if (runnable.length === 0)
      throw new UserError("None of the skills can be measured; see the reasons above.");
    if (!options.yes) {
      const ok = await confirm(
        `This will start ${pc.bold(String(total))} agent sessions for ${runnable.length} skills. Continue?`,
      );
      if (!ok) return 0;
    }

    for (const item of runnable) {
      try {
        const context = await loadRunContext(item.dir as string, options);
        const report: Report = await runReport(context, options, undefined, item.row.name);
        item.row.report = report;
        log.info(
          `${pc.green("✓")} ${item.row.name}: Babel Score ${report.summary.babel.score ?? "n/a"}`,
        );
      } catch (error) {
        item.row.skipped = errorMessage(error);
        log.warn(`${item.row.name}: ${item.row.skipped}`);
      }
    }

    const rows = prepared.map((p) => p.row);
    const out = path.resolve(options.out);
    await writeFile(
      out,
      renderLeaderboard(rows, { version: VERSION, date: new Date().toISOString().slice(0, 10) }),
      "utf8",
    );
    const raw = `${out.replace(/\.md$/i, "")}.json`;
    await writeFile(raw, `${JSON.stringify(rows, null, 2)}\n`, "utf8");
    log.info(`\nWrote ${displayPath(out)} and ${displayPath(raw)}.`);
    return 0;
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
      () => {},
    );
  }
}

const program = new Command()
  .name("leaderboard")
  .description("Measure a list of skills and write LEADERBOARD.md")
  .argument("<skills.json>", "JSON list of skills: repos and/or local paths")
  .option("--out <file>", "where to write the leaderboard", "LEADERBOARD.md")
  .option("--agent <agent>", "agent to test", "claude")
  .option("--langs <codes>", "only test these languages (comma-separated)")
  .option("--trials <n>", "run each prompt n times", intOption(1, 50), 1)
  .option("--concurrency <n>", "agent sessions in parallel", intOption(1, 32), 4)
  .option("--timeout <seconds>", "time limit per run", intOption(10, 3600), 90)
  .option("--model <model>", "model the agent uses")
  .option("--init", "generate prompts for skills that have no tests.json (costs extra calls)")
  .option("-y, --yes", "skip the confirmation prompt")
  .action(async (listFile: string, options: Options) => {
    process.exitCode = await main(listFile, options);
  });

try {
  await program.parseAsync(joinSplitLangs(process.argv));
} catch (error) {
  log.error(errorMessage(error));
  if (error instanceof UserError && error.hint) log.info(pc.dim(error.hint));
  process.exitCode = 2;
}
