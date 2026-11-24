import { describe, expect, it } from "vitest";
import { checkGates } from "../src/gates.js";
import { computeBabelScore, type LanguageScore, type Summary } from "../src/score.js";

function lang(code: string, activationRate: number | null): LanguageScore {
  return {
    lang: code,
    positives: { activated: 0, total: 0, errors: 0 },
    mixed: { activated: 0, total: 0, errors: 0 },
    negatives: { activated: 0, total: 0, errors: 0 },
    activationRate,
    falseActivationRate: 0,
    mixedRate: null,
    otherSkills: {},
  };
}

function summary(...languages: LanguageScore[]): Summary {
  return { languages, babel: computeBabelScore(languages), runs: 0, errors: 0, reportedCostUsd: 0 };
}

describe("checkGates", () => {
  // A weak English baseline: the relative Babel Score is capped at 100 anyway.
  const weak = summary(lang("en", 1 / 3), lang("es", 0.5));

  it("passes everything when no gate is set", () => {
    expect(checkGates(weak, {})).toEqual([]);
  });

  it("catches low absolute activation that the Babel Score hides", () => {
    expect(weak.babel.score).toBe(100);
    expect(checkGates(weak, { minScore: 80 })).toEqual([]);
    expect(checkGates(weak, { minScore: 80, minActivation: 60 })).toEqual([
      "Activation is below the minimum of 60% in English (33%), Spanish (50%).",
    ]);
  });

  it("compares the rounded percentage shown in the report", () => {
    expect(checkGates(summary(lang("en", 2 / 3)), { minActivation: 67 })).toEqual([]);
    expect(checkGates(summary(lang("en", 2 / 3)), { minActivation: 68 })).toHaveLength(1);
  });

  it("fails languages whose runs all errored, and a missing Babel Score", () => {
    const failures = checkGates(summary(lang("es", null)), { minScore: 10, minActivation: 10 });
    expect(failures).toEqual([
      "Babel Score n/a is below the minimum of 10.",
      "Activation is below the minimum of 10% in Spanish (n/a).",
    ]);
  });
});
