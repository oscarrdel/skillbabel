import path from "node:path";
import { createInterface } from "node:readline/promises";
import { InvalidArgumentError } from "commander";
import pc from "picocolors";
import { UserError } from "./errors.js";

/** A path relative to the current directory when it is inside it, absolute otherwise. */
export function displayPath(file: string): string {
  const relative = path.relative(process.cwd(), path.resolve(file));
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : file;
}

/** Human-facing messages go to stderr so stdout stays clean for reports and --json. */
export const log = {
  info(message: string): void {
    process.stderr.write(`${message}\n`);
  },
  warn(message: string): void {
    process.stderr.write(`${pc.yellow("warning")} ${message}\n`);
  },
  error(message: string): void {
    process.stderr.write(`${pc.red("error")} ${message}\n`);
  },
};

export async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    throw new UserError(
      "Confirmation needed, but this is not an interactive terminal.",
      "Pass --yes to skip the confirmation (for example in CI).",
    );
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  // Ctrl+C at the prompt means "no"; closing the interface rejects the pending question.
  rl.on("SIGINT", () => rl.close());
  try {
    const answer = await rl.question(`${question} ${pc.dim("[y/N]")} `);
    return /^y(es)?$/i.test(answer.trim());
  } catch {
    process.stderr.write("\n");
    return false;
  } finally {
    rl.close();
  }
}

/** Builds a commander option parser for an integer within [min, max]. */
export function intOption(min: number, max: number) {
  return (value: string): number => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new InvalidArgumentError(`Expected a whole number from ${min} to ${max}.`);
    }
    return number;
  };
}

/** A single updating progress line on interactive terminals; silent otherwise. */
export function createProgress(enabled = Boolean(process.stderr.isTTY)) {
  let last = "";
  return {
    update(text: string): void {
      if (!enabled) return;
      last = text;
      process.stderr.write(`\r\u001b[K${text}`);
    },
    done(): void {
      if (enabled && last) process.stderr.write("\r\u001b[K");
      last = "";
    },
  };
}
