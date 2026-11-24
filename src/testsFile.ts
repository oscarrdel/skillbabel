import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { errorMessage, UserError } from "./util/errors.js";

export const STATE_DIR = ".skillbabel";
export const TESTS_FILE = "tests.json";
export const LAST_RUN_FILE = "last-run.json";
export const FIX_PROPOSAL_FILE = "fix-proposal.json";
export const LAST_RUN_ALL_FILE = "last-run-all.json";

const testCaseSchema = z.object({
  id: z.string().min(1),
  lang: z.string().min(1),
  kind: z.enum(["positive", "negative"]),
  /** True for prompts that mix the language with English (code-switching). Always positive. */
  mixed: z.boolean().optional(),
  prompt: z.string().trim().min(1),
});

export const testsFileSchema = z
  .object({
    version: z.literal(1),
    skill: z.string().min(1),
    generatedAt: z.string().optional(),
    generatedBy: z.string().optional(),
    /** Display order of languages. Languages that only appear in cases are appended. */
    languages: z.array(z.string().min(1)).default([]),
    cases: z.array(testCaseSchema).min(1, "tests.json has no cases"),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const testCase of file.cases) {
      if (seen.has(testCase.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate case id "${testCase.id}"` });
      }
      seen.add(testCase.id);
    }
  });

export type TestCase = z.infer<typeof testCaseSchema>;
export type TestsFile = z.infer<typeof testsFileSchema>;

export function stateDir(skillDir: string): string {
  return path.join(skillDir, STATE_DIR);
}

export function testsPath(skillDir: string): string {
  return path.join(stateDir(skillDir), TESTS_FILE);
}

export function lastRunPath(skillDir: string): string {
  return path.join(stateDir(skillDir), LAST_RUN_FILE);
}

export function fixProposalPath(skillDir: string): string {
  return path.join(stateDir(skillDir), FIX_PROPOSAL_FILE);
}

/** Languages in display order: the declared order first, then any others found in cases. */
export function orderedLanguages(file: Pick<TestsFile, "languages" | "cases">): string[] {
  const order = [...file.languages];
  for (const testCase of file.cases) if (!order.includes(testCase.lang)) order.push(testCase.lang);
  return order.filter((lang) => file.cases.some((testCase) => testCase.lang === lang));
}

export function parseTestsFile(text: string, source = TESTS_FILE): TestsFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new UserError(`${source} is not valid JSON: ${errorMessage(error)}`);
  }
  const result = testsFileSchema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new UserError(`${source} is invalid:\n${problems}`);
  }
  return result.data;
}

export async function readTestsFile(skillDir: string): Promise<TestsFile> {
  const file = testsPath(skillDir);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new UserError(
      `No tests found at ${file}.`,
      `Generate them first: skillbabel init ${skillDir}`,
    );
  }
  return parseTestsFile(text, file);
}

export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}
