import { readFile } from "node:fs/promises";
import { badgeMarkdown } from "../badge.js";
import type { Report } from "../report/report.js";
import { babelReasonText } from "../score.js";
import { loadSkill } from "../skill.js";
import { lastRunPath } from "../testsFile.js";
import { displayPath, log } from "../util/cli.js";
import { UserError } from "../util/errors.js";

export interface BadgeOptions {
  link?: string;
}

/** Prints the shields.io badge Markdown for the skill's last `test` run. */
export async function badgeCommand(
  dir: string,
  options: BadgeOptions = {},
  write: (text: string) => void = (text) => process.stdout.write(text),
): Promise<number> {
  const skill = await loadSkill(dir);
  const file = lastRunPath(skill.dir);
  let report: Report;
  try {
    report = JSON.parse(await readFile(file, "utf8")) as Report;
  } catch {
    throw new UserError(
      `No results found at ${displayPath(file)}.`,
      `Run the tests first: skillbabel test ${displayPath(skill.dir)}`,
    );
  }
  const babel = report.summary?.babel;
  if (!babel) throw new UserError(`${displayPath(file)} is not a skillbabel report.`);
  if (report.skill?.description !== skill.description) {
    log.warn("The last run measured a different description. Run `skillbabel test` again.");
  }
  if (babel.score === null && babel.reason) log.warn(babelReasonText(babel.reason));
  write(`${badgeMarkdown(babel.score, options.link)}\n`);
  return 0;
}
