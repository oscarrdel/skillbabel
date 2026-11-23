import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import type { TestCase, TestsFile } from "../src/testsFile.js";

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "skillbabel-test-"));
  created.push(dir);
  return dir;
}

export const SKILL_MD = `---
name: commit-helper
description: Writes clear Conventional Commits messages from staged git changes. Use when the user asks for a commit message.
---

# Commit Helper

Run git diff --staged and write the message.
`;

/** Creates `<tmp>/<name>/SKILL.md` and returns the skill directory. */
export async function makeSkillDir(content = SKILL_MD, name = "commit-helper"): Promise<string> {
  const dir = path.join(await tempDir(), name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), content, "utf8");
  return dir;
}

export function makeCases(langs: string[]): TestCase[] {
  return langs.flatMap((lang) => [
    { id: `${lang}-pos-1`, lang, kind: "positive" as const, prompt: `${lang} positive one` },
    { id: `${lang}-pos-2`, lang, kind: "positive" as const, prompt: `${lang} positive two` },
    ...(lang === "en"
      ? []
      : [
          {
            id: `${lang}-mix-1`,
            lang,
            kind: "positive" as const,
            mixed: true,
            prompt: `${lang} mixed`,
          },
        ]),
    { id: `${lang}-neg-1`, lang, kind: "negative" as const, prompt: `${lang} negative one` },
  ]);
}

export async function writeTestsFile(skillDir: string, langs: string[]): Promise<TestsFile> {
  const file: TestsFile = {
    version: 1,
    skill: "commit-helper",
    languages: langs,
    cases: makeCases(langs),
  };
  await mkdir(path.join(skillDir, ".skillbabel"), { recursive: true });
  await writeFile(path.join(skillDir, ".skillbabel", "tests.json"), JSON.stringify(file), "utf8");
  return file;
}
