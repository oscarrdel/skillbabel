import { z } from "zod";
import { BASELINE_LANG, getLanguage, type Language } from "./langs.js";
import type { JsonGenerator } from "./runners/claudeJson.js";
import type { Skill } from "./skill.js";
import type { TestCase, TestsFile } from "./testsFile.js";
import { mapLimit } from "./util/concurrency.js";
import { errorMessage } from "./util/errors.js";

export const POSITIVES_PER_LANG = 3;
export const NEGATIVES_PER_LANG = 2;
export const MIXED_PER_LANG = 1;
const MAX_ATTEMPTS = 2;
const BODY_EXCERPT_CHARS = 1500;

export interface GeneratedPrompts {
  positives: string[];
  negatives: string[];
  /** Empty for English. */
  mixed: string[];
}

const SYSTEM_PROMPT = `You write realistic test prompts for measuring whether an AI coding agent activates an Agent Skill.
Agents decide whether to activate a skill from its name and description alone, so the prompts must sound like real users, not like the description.
Answer only with JSON that matches the provided schema.`;

function wantsMixed(lang: Language): boolean {
  return lang.code !== BASELINE_LANG;
}

export function generationSchema(lang: Language): Record<string, unknown> {
  const list = (count: number) => ({
    type: "array",
    items: { type: "string" },
    minItems: count,
    maxItems: count,
  });
  const properties: Record<string, unknown> = {
    positives: list(POSITIVES_PER_LANG),
    negatives: list(NEGATIVES_PER_LANG),
  };
  const required = ["positives", "negatives"];
  if (wantsMixed(lang)) {
    properties.mixed = list(MIXED_PER_LANG);
    required.push("mixed");
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export function buildGenerationPrompt(
  skill: Pick<Skill, "name" | "description" | "body">,
  lang: Language,
): string {
  const excerpt = skill.body.trim().slice(0, BODY_EXCERPT_CHARS);
  const lines = [
    `Skill name: ${skill.name}`,
    `Skill description: ${skill.description}`,
    "",
    "Skill instructions (excerpt, for context only):",
    '"""',
    excerpt || "(none)",
    '"""',
    "",
    `Write test prompts in ${lang.name}${lang.generatorHint ? `. ${lang.generatorHint}` : "."}`,
    "",
    `1. "positives": exactly ${POSITIVES_PER_LANG} requests that a native ${lang.name} speaker would really type to a coding agent when they need what this skill does.`,
    "   - Write them the way people type in a chat: natural phrasing, and the register and technical vocabulary that native developers actually use, including English loanwords where natives use them.",
    "   - Make them different from each other: one short and casual, one with a little context about the situation, and one indirect where the need is clear but the obvious keywords are not used.",
    "   - Do NOT translate or paraphrase the skill description, and do not mention the skill by name.",
    `2. "negatives": exactly ${NEGATIVES_PER_LANG} near-miss requests in ${lang.name}: related tasks from the same area that this skill does NOT cover and that must NOT activate it.`,
  ];
  if (wantsMixed(lang)) {
    lines.push(
      `3. "mixed": exactly ${MIXED_PER_LANG} request that SHOULD activate the skill, written the way ${lang.name}-speaking developers often type: mostly ${lang.name}, mixed with English technical words or phrases (code-switching).`,
    );
  }
  lines.push(
    "",
    "Every prompt must be self-contained, one or two sentences long, and make sense without attachments.",
  );
  return lines.join("\n");
}

function hasLatinWord(text: string): boolean {
  return /[A-Za-z]{2,}/.test(text);
}

/** Validates the generator's answer for one language. Throws with a reason the model can act on. */
export function validateGenerated(data: unknown, lang: Language): GeneratedPrompts {
  const prompt = z.string().trim().min(3);
  const schema = z.object({
    positives: z.array(prompt).length(POSITIVES_PER_LANG),
    negatives: z.array(prompt).length(NEGATIVES_PER_LANG),
    mixed: wantsMixed(lang)
      ? z.array(prompt).length(MIXED_PER_LANG)
      : z.array(prompt).max(0).optional(),
  });
  const result = schema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`wrong shape (${problems})`);
  }
  const generated: GeneratedPrompts = {
    positives: result.data.positives,
    negatives: result.data.negatives,
    mixed: result.data.mixed ?? [],
  };
  const all = [...generated.positives, ...generated.negatives, ...generated.mixed];
  if (new Set(all.map((p) => p.toLowerCase())).size !== all.length) {
    throw new Error("prompts must all be different");
  }
  if (lang.script) {
    const script = lang.script;
    const wrong = [...generated.positives, ...generated.negatives].find((p) => !script.test(p));
    if (wrong) throw new Error(`this prompt is not written in ${lang.name}: "${wrong}"`);
    const mixed = generated.mixed[0];
    if (mixed !== undefined && (!script.test(mixed) || !hasLatinWord(mixed))) {
      throw new Error(`the mixed prompt must combine ${lang.name} and English: "${mixed}"`);
    }
  }
  return generated;
}

export function toTestCases(langCode: string, generated: GeneratedPrompts): TestCase[] {
  return [
    ...generated.positives.map((prompt, i) => ({
      id: `${langCode}-pos-${i + 1}`,
      lang: langCode,
      kind: "positive" as const,
      prompt,
    })),
    ...generated.mixed.map((prompt, i) => ({
      id: `${langCode}-mix-${i + 1}`,
      lang: langCode,
      kind: "positive" as const,
      mixed: true,
      prompt,
    })),
    ...generated.negatives.map((prompt, i) => ({
      id: `${langCode}-neg-${i + 1}`,
      lang: langCode,
      kind: "negative" as const,
      prompt,
    })),
  ];
}

export async function generateForLanguage(
  skill: Pick<Skill, "name" | "description" | "body">,
  lang: Language,
  generate: JsonGenerator,
  model?: string,
): Promise<{ cases: TestCase[]; costUsd: number }> {
  const basePrompt = buildGenerationPrompt(skill, lang);
  let feedback = "";
  let costUsd = 0;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const response = await generate({
      systemPrompt: SYSTEM_PROMPT,
      prompt: basePrompt + feedback,
      schema: generationSchema(lang),
      ...(model ? { model } : {}),
    });
    costUsd += response.costUsd ?? 0;
    try {
      return { cases: toTestCases(lang.code, validateGenerated(response.data, lang)), costUsd };
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) {
        throw new Error(`Could not generate ${lang.name} prompts: ${errorMessage(error)}`);
      }
      feedback = `\n\nYour previous answer was rejected because ${errorMessage(error)}. Try again.`;
    }
  }
  throw new Error("unreachable");
}

export interface GenerateTestsOptions {
  skill: Pick<Skill, "name" | "description" | "body">;
  langs: string[];
  generate: JsonGenerator;
  generatedBy: string;
  model?: string;
  concurrency?: number;
  onLanguageDone?: (lang: string, cases: TestCase[]) => void;
}

export async function generateTests(
  options: GenerateTestsOptions,
): Promise<{ file: TestsFile; costUsd: number }> {
  const languages = options.langs.map(getLanguage);
  const perLang = await mapLimit(languages, options.concurrency ?? 4, async (lang) => {
    const result = await generateForLanguage(options.skill, lang, options.generate, options.model);
    options.onLanguageDone?.(lang.code, result.cases);
    return result;
  });
  return {
    file: {
      version: 1,
      skill: options.skill.name,
      generatedAt: new Date().toISOString(),
      generatedBy: options.generatedBy,
      languages: options.langs,
      cases: perLang.flatMap((r) => r.cases),
    },
    costUsd: perLang.reduce((sum, r) => sum + r.costUsd, 0),
  };
}
