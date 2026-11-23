import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { LAST_RUN_FILE, stateDir } from "../testsFile.js";

/** Keeps per-run output out of git while tests.json stays versioned. */
export async function ensureStateGitignore(skillDir: string): Promise<void> {
  const dir = stateDir(skillDir);
  const file = path.join(dir, ".gitignore");
  try {
    await access(file);
  } catch {
    await mkdir(dir, { recursive: true });
    await writeFile(file, `${LAST_RUN_FILE}\n`, "utf8");
  }
}
