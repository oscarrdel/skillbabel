import { BASELINE_LANG } from "./langs.js";
import type { CaseResult } from "./suite.js";

export interface Tally {
  /** Runs where the skill activated. */
  activated: number;
  /** Runs that completed (errors excluded). */
  total: number;
  /** Runs that failed and say nothing about activation. */
  errors: number;
}

export interface LanguageScore {
  lang: string;
  /** All prompts that should activate the skill, including mixed-language ones. */
  positives: Tally;
  /** The mixed-language subset of `positives`. */
  mixed: Tally;
  /** Prompts that should not activate the skill. */
  negatives: Tally;
  /** Share of positive runs that activated the skill, 0..1, or null if none completed. */
  activationRate: number | null;
  /** Share of negative runs that wrongly activated the skill, 0..1, or null if none completed. */
  falseActivationRate: number | null;
  mixedRate: number | null;
  /** Other skills activated instead, with how many runs each. */
  otherSkills: Record<string, number>;
}

export type BabelScoreReason =
  | "no-baseline"
  | "baseline-errored"
  | "baseline-zero"
  | "no-other-languages";

export interface BabelScore {
  /** 0..100, or null when it cannot be computed (see `reason`). */
  score: number | null;
  baselineRate: number | null;
  nonEnglishAverage: number | null;
  reason?: BabelScoreReason;
}

export interface Summary {
  languages: LanguageScore[];
  babel: BabelScore;
  runs: number;
  errors: number;
  /** Sum of costs reported by the agent; runs stopped early report nothing. */
  reportedCostUsd: number;
}

const emptyTally = (): Tally => ({ activated: 0, total: 0, errors: 0 });

function rate(tally: Tally): number | null {
  return tally.total === 0 ? null : tally.activated / tally.total;
}

export function scoreLanguage(lang: string, results: readonly CaseResult[]): LanguageScore {
  const positives = emptyTally();
  const mixed = emptyTally();
  const negatives = emptyTally();
  const otherSkills: Record<string, number> = {};
  for (const { case: testCase, trials } of results) {
    if (testCase.lang !== lang) continue;
    const tallies = testCase.kind === "positive" ? [positives] : [negatives];
    if (testCase.mixed) tallies.push(mixed);
    for (const run of trials) {
      if (!run) continue;
      for (const skill of run.otherSkills) otherSkills[skill] = (otherSkills[skill] ?? 0) + 1;
      for (const tally of tallies) {
        if (run.error) {
          tally.errors += 1;
          continue;
        }
        tally.total += 1;
        if (run.activated) tally.activated += 1;
      }
    }
  }
  return {
    lang,
    positives,
    mixed,
    negatives,
    activationRate: rate(positives),
    falseActivationRate: rate(negatives),
    mixedRate: rate(mixed),
    otherSkills,
  };
}

/**
 * Babel Score = average activation rate of non-English languages ÷ English activation rate × 100,
 * capped at 100. It answers: "how much of the English activation survives in other languages?"
 */
export function computeBabelScore(languages: readonly LanguageScore[]): BabelScore {
  const baseline = languages.find((l) => l.lang === BASELINE_LANG);
  const others = languages
    .filter((l) => l.lang !== BASELINE_LANG)
    .map((l) => l.activationRate)
    .filter((r): r is number => r !== null);
  const nonEnglishAverage =
    others.length === 0 ? null : others.reduce((sum, r) => sum + r, 0) / others.length;
  const result = (reason: BabelScoreReason, baselineRate: number | null): BabelScore => ({
    score: null,
    baselineRate,
    nonEnglishAverage,
    reason,
  });

  if (!baseline) return result("no-baseline", null);
  if (baseline.activationRate === null) return result("baseline-errored", null);
  if (baseline.activationRate === 0) return result("baseline-zero", 0);
  if (nonEnglishAverage === null) return result("no-other-languages", baseline.activationRate);
  const score = Math.min(100, Math.round((nonEnglishAverage / baseline.activationRate) * 100));
  return { score, baselineRate: baseline.activationRate, nonEnglishAverage };
}

export function babelReasonText(reason: BabelScoreReason): string {
  switch (reason) {
    case "no-baseline":
      return "English (en) was not tested, so there is no baseline. Add en to --langs.";
    case "baseline-errored":
      return "Every English run failed, so there is no baseline.";
    case "baseline-zero":
      return "The skill never activated in English. Fix the base description first: other languages are measured against English.";
    case "no-other-languages":
      return "Only English was tested; add other languages with --langs.";
  }
}

/** Share of all negative runs, across languages, that wrongly activated the skill. */
export function overallFalseActivation(summary: Summary): number | null {
  let activated = 0;
  let total = 0;
  for (const language of summary.languages) {
    activated += language.negatives.activated;
    total += language.negatives.total;
  }
  return total === 0 ? null : activated / total;
}

export function summarize(results: readonly CaseResult[], langOrder: readonly string[]): Summary {
  const languages = langOrder.map((lang) => scoreLanguage(lang, results));
  let runs = 0;
  let errors = 0;
  let reportedCostUsd = 0;
  for (const { trials } of results) {
    for (const run of trials) {
      if (!run) continue;
      runs += 1;
      if (run.error) errors += 1;
      reportedCostUsd += run.costUsd ?? 0;
    }
  }
  return { languages, babel: computeBabelScore(languages), runs, errors, reportedCostUsd };
}
