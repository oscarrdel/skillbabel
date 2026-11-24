import { languageName } from "../langs.js";
import { percent, type Report } from "../report/report.js";
import type { JsonGenerator } from "../runners/claudeJson.js";
import type { LanguageScore, Summary } from "../score.js";
import { charLength, MAX_DESCRIPTION_LENGTH, type Skill, validateDescription } from "../skill.js";
import { errorMessage } from "../util/errors.js";

const BODY_EXCERPT_CHARS = 1500;
const TARGET_LENGTH = 950;
const MAX_WRITE_TRIES = 3;
/** Test prompts shorter than this (after normalizing) are not checked for copying. */
const MIN_COPY_CHECK_LENGTH = 12;
/** Consecutive words a candidate may not share with a test prompt. */
export const COPY_WORDS = 4;
/** Consecutive Chinese/Japanese/Thai characters a candidate may not share with a test prompt. */
export const COPY_CHARS = 8;
// Script_Extensions so that marks shared by kana (like ー) count as Japanese.
const NO_SPACE_SCRIPT = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;
/** Katakana-only runs are loanword terms such as "コミットメッセージ", not copied phrasing. */
const KATAKANA_ONLY = /^[\p{scx=Katakana}]+$/u;

export const FIX_SYSTEM_PROMPT = `You improve Agent Skill descriptions so that coding agents activate the skill for users who write in languages other than English.
Agents choose skills from the name and description alone. You keep descriptions accurate and narrow: they must still not match unrelated requests.
Answer only with JSON that matches the provided schema.`;

export const FIX_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    description: { type: "string" },
    rationale: { type: "string" },
  },
  required: ["description", "rationale"],
  additionalProperties: false,
};

export interface PreviousAttempt {
  description: string;
  reasons: string[];
  summary: Summary;
}

export interface FixRequest {
  skill: Pick<Skill, "name" | "description" | "body">;
  baseline: Report;
  targets: LanguageScore[];
  previous: PreviousAttempt[];
}

export interface Candidate {
  description: string;
  rationale: string;
  costUsd: number;
}

function quote(text: string): string {
  return `"${text.replaceAll('"', '\\"')}"`;
}

function languageSection(baseline: Report, target: LanguageScore): string {
  const cases = baseline.cases.filter((c) => c.lang === target.lang);
  const missed = cases.filter(
    (c) => c.kind === "positive" && c.trials.some((t) => !t.error && !t.activated),
  );
  const negatives = cases.filter((c) => c.kind === "negative");
  const lines = [
    `${languageName(target.lang)} (${target.lang}): activated on ${target.positives.activated} of ${target.positives.total} test requests. Missed requests:`,
    ...missed.map((c) => `  - ${quote(c.prompt)}`),
  ];
  if (negatives.length > 0) {
    lines.push(
      `Requests in ${languageName(target.lang)} that must NOT activate it:`,
      ...negatives.map((c) => {
        const wrong = c.trials.some((t) => t.activated);
        return `  - ${quote(c.prompt)}${wrong ? " (it wrongly activated on this one)" : ""}`;
      }),
    );
  }
  return lines.join("\n");
}

function attemptSection(attempt: PreviousAttempt, index: number): string {
  const rates = attempt.summary.languages
    .map((l) => `${l.lang} ${percent(l.activationRate)}`)
    .join(", ");
  return [
    `Attempt ${index + 1}: ${quote(attempt.description)}`,
    `  Rejected because ${attempt.reasons.join("; ")}.`,
    `  Activation per language: ${rates}.`,
  ].join("\n");
}

export function buildFixPrompt(request: FixRequest): string {
  const { skill, baseline, targets, previous } = request;
  const lines = [
    `Skill name: ${skill.name}`,
    `Current description (${charLength(skill.description)} characters):`,
    '"""',
    skill.description,
    '"""',
    "",
    "Skill instructions (excerpt, for context only):",
    '"""',
    skill.body.trim().slice(0, BODY_EXCERPT_CHARS) || "(none)",
    '"""',
    "",
    "This skill activates for English requests, but agents miss it for requests in these languages:",
    "",
    ...targets.flatMap((target) => [languageSection(baseline, target), ""]),
    "Write a new description that:",
    "1. Keeps the current English description as its core, first and essentially unchanged, so English activation does not get worse.",
    `2. Adds compact trigger phrases for ${targets.map((t) => languageName(t.lang)).join(", ")}: the words and short phrases (1 to 3 words each) that native speakers commonly use to name this task (verbs, nouns, common English loanwords), grouped by language. For example: Also use for requests in other languages, e.g. es: "…", "…"; ja: "…", "…".`,
    `3. Generalizes. The missed requests are a test set: use them only to understand how people ask, and write the phrases from your own knowledge of each language. Never reuse ${COPY_WORDS} or more consecutive words (or ${COPY_CHARS} or more consecutive characters in Chinese, Japanese or Thai) from any request; a description that memorizes the test would score well here and fail real users.`,
    "4. Stays narrow: the requests that must not activate the skill should still not match.",
    `5. Is plain text on one line, with no XML tags or angle brackets, and at most ${MAX_DESCRIPTION_LENGTH} characters in total (aim for ${TARGET_LENGTH} or fewer). If space is tight, tighten the English wording without changing its meaning.`,
    "",
    'In "rationale", explain your change in one sentence.',
  ];
  if (previous.length > 0) {
    lines.push(
      "",
      "These earlier attempts were tested and rejected. Try a different approach:",
      ...previous.map(attemptSection),
    );
  }
  return lines.join("\n");
}

function normalizeForCopyCheck(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s\p{P}\p{S}]+/u)
    .filter(Boolean);
}

/** The first run of `n` consecutive words that `text` shares with `source`, if any. */
export function sharedWordRun(text: string, source: string, n = COPY_WORDS): string | undefined {
  const sourceWords = words(source);
  const runs = new Set<string>();
  for (let i = 0; i + n <= sourceWords.length; i++) runs.add(sourceWords.slice(i, i + n).join(" "));
  const textWords = words(text);
  for (let i = 0; i + n <= textWords.length; i++) {
    const run = textWords.slice(i, i + n).join(" ");
    if (runs.has(run)) return run;
  }
  return undefined;
}

/**
 * The first run of `n` consecutive characters from a script written without spaces (Chinese,
 * Japanese, Thai) that `text` shares with `source`. Word runs cannot catch copies there.
 */
export function sharedCharRun(text: string, source: string, n = COPY_CHARS): string | undefined {
  const chars = [...source];
  for (let i = 0; i + n <= chars.length; i++) {
    const window = chars.slice(i, i + n);
    const run = window.join("");
    if (!window.every((char) => NO_SPACE_SCRIPT.test(char)) || KATAKANA_ONLY.test(run)) continue;
    if (text.includes(run)) return run;
  }
  return undefined;
}

/** Collapses the candidate onto one line, as the frontmatter expects. */
export function normalizeDescription(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Problems that make a candidate unusable before spending any test runs on it. */
export function checkCandidate(
  description: string,
  current: string,
  testPrompts: readonly string[],
): string[] {
  const problems = validateDescription(description);
  if (normalizeDescription(current) === description) {
    problems.push("it is identical to the current description");
  }
  const haystack = normalizeForCopyCheck(description);
  const copied = testPrompts.find((prompt) => {
    const needle = normalizeForCopyCheck(prompt);
    return needle.length >= MIN_COPY_CHECK_LENGTH && haystack.includes(needle);
  });
  if (copied) {
    problems.push(
      `it copies the test request ${quote(copied)} word for word; use shorter phrases instead`,
    );
    return problems;
  }
  // Text the description already had cannot count as copying from the tests.
  for (const prompt of testPrompts) {
    const run = sharedWordRun(description, prompt) ?? sharedCharRun(description, prompt);
    if (run && !normalizeForCopyCheck(current).includes(normalizeForCopyCheck(run))) {
      problems.push(
        `it reuses "${run}" from the test request ${quote(prompt)}; write phrases from your own knowledge of the language instead`,
      );
      break;
    }
  }
  return problems;
}

/** Asks the generator for a valid candidate, feeding back validation problems. */
export async function writeCandidate(
  request: FixRequest,
  generate: JsonGenerator,
  model?: string,
): Promise<Candidate> {
  const testPrompts = request.baseline.cases.map((c) => c.prompt);
  const basePrompt = buildFixPrompt(request);
  let feedback = "";
  let costUsd = 0;
  let lastProblem = "";
  for (let attempt = 1; attempt <= MAX_WRITE_TRIES; attempt++) {
    const response = await generate({
      systemPrompt: FIX_SYSTEM_PROMPT,
      prompt: basePrompt + feedback,
      schema: FIX_SCHEMA,
      ...(model ? { model } : {}),
    });
    costUsd += response.costUsd ?? 0;
    try {
      const data = response.data as { description?: unknown; rationale?: unknown };
      if (typeof data?.description !== "string") throw new Error("the answer has no description");
      const description = normalizeDescription(data.description);
      const problems = checkCandidate(description, request.skill.description, testPrompts);
      if (problems.length > 0) throw new Error(problems.join("; "));
      const rationale = typeof data.rationale === "string" ? data.rationale.trim() : "";
      return { description, rationale, costUsd };
    } catch (error) {
      lastProblem = errorMessage(error);
      feedback = `\n\nYour previous answer was rejected because ${lastProblem}. Try again.`;
    }
  }
  throw new Error(
    `Could not get a valid description after ${MAX_WRITE_TRIES} tries: ${lastProblem}`,
  );
}
