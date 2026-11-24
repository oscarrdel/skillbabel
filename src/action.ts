import { appendFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { badgeMarkdown } from "./badge.js";
import { testCommand } from "./commands/test.js";
import { checkGates, type Gates } from "./gates.js";
import type { Report } from "./report/report.js";
import type { AgentRunner } from "./runners/types.js";
import { loadSkill } from "./skill.js";
import { lastRunPath } from "./testsFile.js";
import { UserError } from "./util/errors.js";
import { findExecutable } from "./util/which.js";

/** Reads an action input the way the runner exposes it: INPUT_<NAME> with spaces as `_`. */
export function getInput(name: string, env: NodeJS.ProcessEnv = process.env): string {
  return (env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`] ?? "").trim();
}

function intInput(name: string, min: number, max: number, env: NodeJS.ProcessEnv) {
  const raw = getInput(name, env);
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UserError(
      `The ${name} input must be a whole number from ${min} to ${max} (got "${raw}").`,
    );
  }
  return value;
}

/** Escapes a message for a workflow command such as ::error:: */
export function escapeCommand(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

async function setOutput(name: string, value: string, env: NodeJS.ProcessEnv): Promise<void> {
  const file = env.GITHUB_OUTPUT;
  if (!file) return;
  const delimiter = `skillbabel_${Math.random().toString(36).slice(2)}`;
  await appendFile(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`, "utf8");
}

const INSTALL_VERSION = /^(stable|latest|\d+\.\d+\.\d+)$/;

/** Installs Claude Code with the official native installer (Linux and macOS runners). */
export async function installClaudeCode(version: string, env: NodeJS.ProcessEnv = process.env) {
  if (!INSTALL_VERSION.test(version)) {
    throw new UserError(
      `claude-code-version must be "stable", "latest" or a version like 2.1.331 (got "${version}").`,
    );
  }
  if (process.platform === "win32") {
    throw new UserError(
      "Claude Code is not installed on this Windows runner.",
      "Install it in an earlier step, or use a Linux or macOS runner.",
    );
  }
  process.stdout.write(`Installing Claude Code (${version})…\n`);
  await execa("bash", ["-c", `curl -fsSL https://claude.ai/install.sh | bash -s ${version}`], {
    stdio: "inherit",
  });
  const bin = path.join(os.homedir(), ".local", "bin");
  env.PATH = `${bin}${path.delimiter}${env.PATH ?? ""}`;
  if (env.GITHUB_PATH) await appendFile(env.GITHUB_PATH, `${bin}\n`, "utf8");
  if (!(await findExecutable("claude", env))) {
    throw new UserError(`Claude Code was installed but \`claude\` is not in ${bin}.`);
  }
}

export interface ActionDeps {
  runner?: AgentRunner;
  env?: NodeJS.ProcessEnv;
  install?: (version: string) => Promise<void>;
}

/** Runs `skillbabel test` with the action's inputs and publishes summary and outputs. */
export async function runAction(deps: ActionDeps = {}): Promise<number> {
  const env = deps.env ?? process.env;
  const skillDir = getInput("skill-dir", env);
  if (!skillDir) throw new UserError("The skill-dir input is required.");

  for (const [input, variable] of [
    ["anthropic-api-key", "ANTHROPIC_API_KEY"],
    ["claude-code-oauth-token", "CLAUDE_CODE_OAUTH_TOKEN"],
  ] as const) {
    const value = getInput(input, env);
    if (!value) continue;
    process.stdout.write(`::add-mask::${value}\n`);
    env[variable] = value;
  }
  if (env.GITHUB_ACTIONS === "true" && !env.ANTHROPIC_API_KEY && !env.CLAUDE_CODE_OAUTH_TOKEN) {
    throw new UserError(
      "Claude Code has no credentials.",
      "Pass the anthropic-api-key input from a secret (or claude-code-oauth-token).",
    );
  }

  if (!deps.runner && !(await findExecutable("claude", env))) {
    await (deps.install ?? ((v) => installClaudeCode(v, env)))(
      getInput("claude-code-version", env) || "stable",
    );
  }

  const gates: Gates = {};
  const minScore = intInput("min-score", 0, 100, env);
  if (minScore !== undefined) gates.minScore = minScore;
  const minActivation = intInput("min-activation", 0, 100, env);
  if (minActivation !== undefined) gates.minActivation = minActivation;
  const code = await testCommand(
    skillDir,
    {
      agent: "claude",
      ...(getInput("langs", env) ? { langs: getInput("langs", env) } : {}),
      trials: intInput("trials", 1, 50, env) ?? 1,
      concurrency: intInput("concurrency", 1, 32, env) ?? 4,
      timeout: 90,
      ...(getInput("model", env) ? { model: getInput("model", env) } : {}),
      ...gates,
      ...(env.GITHUB_STEP_SUMMARY ? { markdown: env.GITHUB_STEP_SUMMARY } : {}),
      yes: true,
      verbose: true,
    },
    { ...(deps.runner ? { runner: deps.runner } : {}), color: true },
  );

  const skill = await loadSkill(skillDir);
  const report = JSON.parse(await readFile(lastRunPath(skill.dir), "utf8")) as Report;
  const score = report.summary.babel.score;
  await setOutput("babel-score", score === null ? "" : String(score), env);
  await setOutput("badge", badgeMarkdown(score), env);
  await setOutput("report", lastRunPath(skill.dir), env);
  for (const failure of checkGates(report.summary, gates)) {
    process.stdout.write(`::error title=skillbabel::${escapeCommand(failure)}\n`);
  }
  return code;
}
