import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { FIX_PROPOSAL_FILE, LAST_RUN_ALL_FILE, LAST_RUN_FILE, stateDir } from "../testsFile.js";

/** Files in `.skillbabel/` that are per-run output and should stay out of git. */
const IGNORED = [LAST_RUN_FILE, LAST_RUN_ALL_FILE, FIX_PROPOSAL_FILE];

/** Keeps per-run output out of git while tests.json stays versioned. */
export async function ensureStateGitignore(skillDir: string): Promise<void> {
  const dir = stateDir(skillDir);
  const file = path.join(dir, ".gitignore");
  const current = await readFile(file, "utf8").catch(() => "");
  const lines = current.split(/\r?\n/).map((line) => line.trim());
  const missing = IGNORED.filter((entry) => !lines.includes(entry));
  if (missing.length === 0) return;
  const prefix = current && !current.endsWith("\n") ? `${current}\n` : current;
  await mkdir(dir, { recursive: true });
  await writeFile(file, `${prefix}${missing.join("\n")}\n`, "utf8");
}
