import { BASELINE_LANG } from "../langs.js";
import { percent } from "../report/report.js";
import type { LanguageScore, Summary } from "../score.js";

export interface Verdict {
  accepted: boolean;
  /** Why the candidate was rejected; empty when accepted. */
  reasons: string[];
}

export function englishRate(summary: Summary): number | null {
  return summary.languages.find((l) => l.lang === BASELINE_LANG)?.activationRate ?? null;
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

/** Non-English languages where at least one positive run missed. */
export function failingLanguages(summary: Summary): LanguageScore[] {
  return summary.languages.filter(
    (l) => l.lang !== BASELINE_LANG && l.activationRate !== null && l.activationRate < 1,
  );
}

/**
 * Accepts a candidate description only if non-English activation improves, English does not
 * get worse, and false activations do not increase (a description that matches everything
 * would otherwise "win").
 */
export function judgeCandidate(before: Summary, after: Summary): Verdict {
  const reasons: string[] = [];

  const enBefore = englishRate(before);
  const enAfter = englishRate(after);
  if (enAfter === null) reasons.push("every English run failed");
  else if (enBefore !== null && enAfter < enBefore) {
    reasons.push(`English activation dropped (${percent(enBefore)} → ${percent(enAfter)})`);
  }

  const otherBefore = before.babel.nonEnglishAverage;
  const otherAfter = after.babel.nonEnglishAverage;
  if (otherAfter === null) reasons.push("every non-English run failed");
  else if (otherBefore !== null && otherAfter <= otherBefore) {
    reasons.push(
      `non-English activation did not improve (${percent(otherBefore)} → ${percent(otherAfter)})`,
    );
  }

  const falseBefore = overallFalseActivation(before) ?? 0;
  const falseAfter = overallFalseActivation(after) ?? 0;
  if (falseAfter > falseBefore) {
    reasons.push(`false activations increased (${percent(falseBefore)} → ${percent(falseAfter)})`);
  }

  return { accepted: reasons.length === 0, reasons };
}
