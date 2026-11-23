import { describe, expect, it } from "vitest";
import type { RunResult } from "../src/runners/types.js";
import { computeBabelScore, type LanguageScore, scoreLanguage, summarize } from "../src/score.js";
import type { CaseResult } from "../src/suite.js";
import type { TestCase } from "../src/testsFile.js";

const run = (activated: boolean, extra: Partial<RunResult> = {}): RunResult => ({
  activated,
  otherSkills: [],
  durationMs: 1,
  ...extra,
});

const result = (
  testCase: Partial<TestCase> & Pick<TestCase, "lang" | "kind">,
  trials: RunResult[],
): CaseResult => ({
  case: { id: `${testCase.lang}-${Math.random()}`, prompt: "p", ...testCase },
  trials,
});

const lang = (code: string, activationRate: number | null): LanguageScore => ({
  lang: code,
  positives: { activated: 0, total: 0, errors: 0 },
  mixed: { activated: 0, total: 0, errors: 0 },
  negatives: { activated: 0, total: 0, errors: 0 },
  activationRate,
  falseActivationRate: 0,
  mixedRate: null,
  otherSkills: {},
});

describe("scoreLanguage", () => {
  const results = [
    result({ lang: "es", kind: "positive" }, [run(true), run(false)]),
    result({ lang: "es", kind: "positive", mixed: true }, [
      run(true),
      run(false, { error: "timed out" }),
    ]),
    result({ lang: "es", kind: "negative" }, [run(true), run(false, { otherSkills: ["debug"] })]),
    result({ lang: "en", kind: "positive" }, [run(true)]),
  ];

  it("counts positives (including mixed), negatives and errors per language", () => {
    const es = scoreLanguage("es", results);
    expect(es.positives).toEqual({ activated: 2, total: 3, errors: 1 });
    expect(es.mixed).toEqual({ activated: 1, total: 1, errors: 1 });
    expect(es.negatives).toEqual({ activated: 1, total: 2, errors: 0 });
    expect(es.activationRate).toBeCloseTo(2 / 3);
    expect(es.falseActivationRate).toBe(0.5);
    expect(es.mixedRate).toBe(1);
    expect(es.otherSkills).toEqual({ debug: 1 });
  });

  it("returns null rates when every run errored", () => {
    const only = [result({ lang: "fr", kind: "positive" }, [run(false, { error: "x" })])];
    expect(scoreLanguage("fr", only).activationRate).toBeNull();
  });
});

describe("computeBabelScore", () => {
  it("divides the non-English average by English", () => {
    const score = computeBabelScore([lang("en", 1), lang("es", 0.5), lang("zh", 1)]);
    expect(score).toEqual({ score: 75, baselineRate: 1, nonEnglishAverage: 0.75 });
  });

  it("is relative to English, not absolute", () => {
    expect(computeBabelScore([lang("en", 0.5), lang("es", 0.25)]).score).toBe(50);
  });

  it("caps at 100 when other languages beat English", () => {
    expect(computeBabelScore([lang("en", 0.5), lang("es", 1)]).score).toBe(100);
  });

  it("refuses to divide by a zero English baseline", () => {
    expect(computeBabelScore([lang("en", 0), lang("es", 1)])).toMatchObject({
      score: null,
      reason: "baseline-zero",
    });
  });

  it("needs English", () => {
    expect(computeBabelScore([lang("es", 1)]).reason).toBe("no-baseline");
  });

  it("needs another language", () => {
    expect(computeBabelScore([lang("en", 1)]).reason).toBe("no-other-languages");
  });

  it("skips languages whose runs all errored", () => {
    expect(computeBabelScore([lang("en", 1), lang("es", 0.5), lang("zh", null)]).score).toBe(50);
  });
});

describe("summarize", () => {
  it("totals runs, errors and reported cost", () => {
    const summary = summarize(
      [
        result({ lang: "en", kind: "positive" }, [run(true, { costUsd: 0.01 }), run(true)]),
        result({ lang: "es", kind: "positive" }, [run(false, { error: "x", costUsd: 0.02 })]),
      ],
      ["en", "es"],
    );
    expect(summary.runs).toBe(3);
    expect(summary.errors).toBe(1);
    expect(summary.reportedCostUsd).toBeCloseTo(0.03);
    expect(summary.languages.map((l) => l.lang)).toEqual(["en", "es"]);
  });
});
