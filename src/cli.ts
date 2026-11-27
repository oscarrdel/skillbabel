#!/usr/bin/env node
import { Command, CommanderError, Option } from "commander";
import pc from "picocolors";
import { badgeCommand } from "./commands/badge.js";
import { fixCommand, MAX_FIX_ATTEMPTS } from "./commands/fix.js";
import { initCommand } from "./commands/init.js";
import { testCommand } from "./commands/test.js";
import { DEFAULT_LANGS, joinSplitLangs } from "./langs.js";
import { ALL_AGENTS, RUNNERS } from "./runners/index.js";
import { cleanupSandboxesSync } from "./sandbox.js";
import { intOption, log } from "./util/cli.js";
import { UserError } from "./util/errors.js";
import { VERSION } from "./version.js";

const program = new Command();

program
  .name("skillbabel")
  .description("Measure whether an Agent Skill activates when users write in other languages.")
  .version(VERSION)
  .showHelpAfterError()
  .exitOverride();

program
  .command("init")
  .description("write multilingual test prompts to <skill-dir>/.skillbabel/tests.json")
  .argument("<skill-dir>", "directory that contains SKILL.md")
  .option("--langs <codes>", `comma-separated language codes (default: ${DEFAULT_LANGS.join(",")})`)
  .option("--model <model>", "model Claude Code uses to write the prompts")
  .option("-f, --force", "overwrite an existing tests.json")
  .action(async (dir: string, options) => {
    await initCommand(dir, options);
  });

/** Options shared by the commands that run prompts against an agent. */
function withRunOptions(command: Command, { allowAll = false } = {}): Command {
  const agents = Object.keys(RUNNERS);
  return command
    .addOption(
      new Option(
        "--agent <agent>",
        allowAll ? "agent to test, or all to compare every installed agent" : "agent to test",
      )
        .choices(allowAll ? [...agents, ALL_AGENTS] : agents)
        .default("claude"),
    )
    .option("--langs <codes>", "only test these languages (comma-separated)")
    .option("--trials <n>", "run each prompt n times", intOption(1, 50), 1)
    .option("--concurrency <n>", "agent sessions in parallel", intOption(1, 32), 4)
    .option("--timeout <seconds>", "time limit per run", intOption(10, 3600), 90)
    .option("--model <model>", "model the agent uses (default: the agent's default)")
    .option("-y, --yes", "skip the confirmation prompt");
}

withRunOptions(
  program
    .command("test")
    .description("run the prompts against an agent and report activation per language")
    .argument("<skill-dir>", "directory that contains SKILL.md and .skillbabel/tests.json"),
  { allowAll: true },
)
  .option("--json", "print the full report as JSON")
  .option("--markdown <file>", "also write a Markdown report to <file>")
  .option(
    "--min-score <n>",
    "exit with code 1 if the Babel Score is below n (for CI)",
    intOption(0, 100),
  )
  .option(
    "--min-activation <percent>",
    "exit with code 1 if any language activates on fewer than <percent>% of its positive prompts",
    intOption(0, 100),
  )
  .option("-v, --verbose", "list every prompt that went the wrong way")
  .action(async (dir: string, options) => {
    process.exitCode = await testCommand(dir, options);
  });

withRunOptions(
  program
    .command("fix")
    .description(
      "rewrite the description so the skill activates in more languages (dry run unless --write)",
    )
    .argument("<skill-dir>", "directory that contains SKILL.md and .skillbabel/tests.json"),
)
  .option(
    "--attempts <n>",
    `candidate descriptions to test (at most ${MAX_FIX_ATTEMPTS})`,
    intOption(1, MAX_FIX_ATTEMPTS),
    MAX_FIX_ATTEMPTS,
  )
  .option("--writer-model <model>", "model Claude Code uses to write the new description")
  .option("--write", "write the accepted description to SKILL.md")
  .option("--fresh", "ignore the saved baseline and proposal, and measure again")
  .option("-v, --verbose", "print each candidate description")
  .action(async (dir: string, options) => {
    process.exitCode = await fixCommand(dir, options);
  });

program
  .command("badge")
  .description("print a shields.io badge with the Babel Score of the last test run")
  .argument("<skill-dir>", "directory that contains SKILL.md")
  .option("--link <url>", "make the badge a link to <url>")
  .action(async (dir: string, options) => {
    process.exitCode = await badgeCommand(dir, options);
  });

process.once("SIGINT", () => {
  cleanupSandboxesSync();
  process.stderr.write("\nInterrupted.\n");
  process.exit(130);
});

try {
  await program.parseAsync(joinSplitLangs(process.argv));
} catch (error) {
  if (error instanceof CommanderError) {
    // Commander already printed the message (or the help/version text).
    process.exitCode = error.exitCode === 0 ? 0 : 2;
  } else if (error instanceof UserError) {
    log.error(error.message);
    if (error.hint) log.info(pc.dim(error.hint));
    process.exitCode = 2;
  } else {
    log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 2;
  }
}
