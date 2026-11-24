import { languageName } from "./langs.js";
import { percent } from "./report/report.js";
import type { Summary } from "./score.js";

/** Thresholds that make `test` (and the GitHub Action) fail, for CI. */
export interface Gates {
  /** Minimum Babel Score, 0..100. */
  minScore?: number;
  /**
   * Minimum activation, in percent, that every tested language must reach on its positive
   * prompts. The Babel Score is relative to English, so a weak English baseline can still score
   * 100; this gate checks absolute activation.
   */
  minActivation?: number;
}

/** Returns one message per failed gate; empty when everything passes. */
export function checkGates(summary: Summary, gates: Gates): string[] {
  const failures: string[] = [];
  if (gates.minScore !== undefined) {
    const score = summary.babel.score;
    if (score === null || score < gates.minScore) {
      failures.push(`Babel Score ${score ?? "n/a"} is below the minimum of ${gates.minScore}.`);
    }
  }
  const minActivation = gates.minActivation;
  if (minActivation !== undefined) {
    // Compare the rounded percentage, the same number the report shows.
    const below = summary.languages.filter(
      (l) => l.activationRate === null || Math.round(l.activationRate * 100) < minActivation,
    );
    if (below.length > 0) {
      const list = below
        .map((l) => `${languageName(l.lang)} (${percent(l.activationRate)})`)
        .join(", ");
      failures.push(`Activation is below the minimum of ${minActivation}% in ${list}.`);
    }
  }
  return failures;
}
