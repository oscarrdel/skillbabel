import { rmSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SkillUnderTest } from "./runners/types.js";
import { SKILL_FILE } from "./skill.js";
import { STATE_DIR } from "./testsFile.js";

/** Entries never copied into a sandbox: skillbabel's own state and heavy, irrelevant folders. */
const EXCLUDED = new Set([STATE_DIR, ".git", "node_modules"]);

const liveSandboxes = new Set<string>();

export interface Sandbox {
  /** Temporary working directory for the agent. */
  root: string;
  /** Where the skill was installed inside `root`. */
  skillDir: string;
  dispose(): Promise<void>;
}

/**
 * Creates a temporary directory that contains only a copy of the skill at
 * `<root>/<skillsDir>/<name>/`, e.g. `.claude/skills/commit-helper/`.
 */
export async function createSandbox(skill: SkillUnderTest, skillsDir: string): Promise<Sandbox> {
  const root = await mkdtemp(path.join(os.tmpdir(), "skillbabel-"));
  liveSandboxes.add(root);
  const skillDir = path.join(root, skillsDir, skill.name);
  const source = path.resolve(skill.dir);
  await cp(source, skillDir, {
    recursive: true,
    filter: (src) => src === source || !EXCLUDED.has(path.basename(src)),
  });
  if (skill.skillMd !== undefined) {
    await writeFile(path.join(skillDir, SKILL_FILE), skill.skillMd, "utf8");
  }
  return {
    root,
    skillDir,
    async dispose() {
      liveSandboxes.delete(root);
      // A just-killed agent can still hold file handles on Windows; retry, then give up quietly.
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
        () => {},
      );
    },
  };
}

/** Best-effort synchronous cleanup for Ctrl+C. */
export function cleanupSandboxesSync(): void {
  for (const dir of liveSandboxes) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore: the OS cleans its temp dir eventually.
    }
  }
  liveSandboxes.clear();
}
