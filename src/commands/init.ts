import { access } from "node:fs/promises";
import pc from "picocolors";
import { generateTests } from "../generate.js";
import { BASELINE_LANG, DEFAULT_LANGS, languageName, parseLangList } from "../langs.js";
import { ClaudeRunner } from "../runners/claude.js";
import { claudeJsonGenerator, type JsonGenerator } from "../runners/claudeJson.js";
import { loadSkill } from "../skill.js";
import { testsPath, writeJson } from "../testsFile.js";
import { displayPath, log } from "../util/cli.js";
import { UserError } from "../util/errors.js";
import { ensureStateGitignore } from "./state.js";

export interface InitOptions {
  langs?: string;
  model?: string;
  force?: boolean;
}

export interface InitDeps {
  generate?: JsonGenerator;
  /** Version label stored in tests.json; looked up from `claude --version` when omitted. */
  generatorVersion?: string;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function initCommand(dir: string, options: InitOptions, deps: InitDeps = {}) {
  const skill = await loadSkill(dir);
  for (const warning of skill.warnings) log.warn(warning);

  const langs = options.langs ? parseLangList(options.langs) : [...DEFAULT_LANGS];
  if (!langs.includes(BASELINE_LANG)) {
    log.warn("English (en) is not in --langs. The Babel Score needs English as its baseline.");
  }

  const file = testsPath(skill.dir);
  if (!options.force && (await exists(file))) {
    throw new UserError(
      `${displayPath(file)} already exists.`,
      "Edit it by hand, or pass --force to regenerate it (this discards your edits).",
    );
  }

  const version = deps.generatorVersion ?? (await new ClaudeRunner().check()).version;
  const generate = deps.generate ?? claudeJsonGenerator();
  log.info(
    `Writing test prompts for ${pc.cyan(skill.name)} in ${langs.length} languages with Claude Code ${version}…`,
  );

  const { file: tests, costUsd } = await generateTests({
    skill,
    langs,
    generate,
    generatedBy: `Claude Code ${version}${options.model ? ` (${options.model})` : ""}`,
    ...(options.model ? { model: options.model } : {}),
    onLanguageDone: (lang, cases) =>
      log.info(
        `  ${pc.green("✓")} ${lang.padEnd(3)}${languageName(lang)} ${pc.dim(`(${cases.length} prompts)`)}`,
      ),
  });
  await writeJson(file, tests);
  await ensureStateGitignore(skill.dir);

  const cost = costUsd > 0 ? pc.dim(` Cost reported by Claude Code: $${costUsd.toFixed(3)}.`) : "";
  log.info(
    `\nWrote ${tests.cases.length} prompts to ${pc.bold(displayPath(file))}.${cost}\nReview and edit them (commit the file so runs are reproducible), then run:\n  skillbabel test ${displayPath(skill.dir)}`,
  );
}
