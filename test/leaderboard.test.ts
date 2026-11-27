import { describe, expect, it } from "vitest";
import {
  type LeaderboardRow,
  parseSkillList,
  rankRows,
  renderLeaderboard,
  sourceLink,
} from "../src/leaderboard.js";
import type { Report } from "../src/report/report.js";
import { computeBabelScore, type LanguageScore } from "../src/score.js";

function lang(code: string, rate: number, falseActivated = 0): LanguageScore {
  return {
    lang: code,
    positives: { activated: 0, total: 3, errors: 0 },
    mixed: { activated: 0, total: 0, errors: 0 },
    negatives: { activated: falseActivated, total: 2, errors: 0 },
    activationRate: rate,
    falseActivationRate: falseActivated / 2,
    mixedRate: null,
    otherSkills: {},
  };
}

function report(...languages: LanguageScore[]): Report {
  return {
    tool: { name: "skillbabel", version: "0.1.0" },
    skill: { name: "x", description: "d" },
    agent: {
      id: "claude",
      name: "Claude Code",
      version: "2.1.331",
      model: null,
      experimental: false,
    },
    startedAt: "2026-11-27T00:00:00.000Z",
    durationMs: 1,
    trials: 1,
    summary: {
      languages,
      babel: computeBabelScore(languages),
      runs: 0,
      errors: 0,
      reportedCostUsd: 0,
    },
    cases: [],
  };
}

describe("parseSkillList", () => {
  it("accepts an array or { skills: [...] }", () => {
    expect(parseSkillList('[{"path":"a"}]')).toEqual([{ path: "a" }]);
    expect(parseSkillList('{"skills":[{"repo":"https://github.com/o/r","path":"s/x"}]}')).toEqual([
      { repo: "https://github.com/o/r", path: "s/x" },
    ]);
  });

  it("rejects entries without a source, unsafe refs and non-URL repos", () => {
    expect(() => parseSkillList('[{"name":"x"}]')).toThrow(/needs a repo, a path, or both/);
    expect(() =>
      parseSkillList('[{"repo":"https://github.com/o/r","ref":"main; rm -rf /"}]'),
    ).toThrow(/ref may only contain/);
    expect(() => parseSkillList('[{"repo":"--upload-pack=evil"}]')).toThrow(/https:\/\/ or git@/);
    expect(() => parseSkillList("[]")).toThrow(/empty/);
    expect(() => parseSkillList("nope")).toThrow(/not valid JSON/);
  });
});

describe("sourceLink", () => {
  it("links GitHub repos to the skill folder", () => {
    expect(sourceLink({ repo: "https://github.com/o/r.git", path: "skills/pdf", ref: "v1" })).toBe(
      "[o/r/skills/pdf](https://github.com/o/r/tree/v1/skills/pdf)",
    );
    expect(sourceLink({ repo: "git@example.com:o/r.git" })).toBe(
      "[git@example.com:o/r.git](git@example.com:o/r.git)",
    );
    expect(sourceLink({ path: "examples/commit-helper" })).toBe("`examples/commit-helper`");
  });
});

describe("renderLeaderboard", () => {
  const rows: LeaderboardRow[] = [
    { entry: { path: "b" }, name: "weak", report: report(lang("en", 1), lang("es", 0.25)) },
    {
      entry: { path: "a" },
      name: "strong",
      report: report(lang("en", 1), lang("es", 1, 1)),
      generatedTests: true,
    },
    { entry: { path: "c" }, name: "broken", skipped: "no .skillbabel/tests.json" },
  ];

  it("ranks by Babel Score", () => {
    expect(rankRows(rows).map((r) => r.name)).toEqual(["strong", "weak"]);
  });

  it("renders the table, footnotes, skipped skills and method", () => {
    const markdown = renderLeaderboard(rows, { version: "0.1.0", date: "2026-11-27" });
    expect(markdown).toContain("| 1 | `strong` \\* | 100 | 100% | 100% | 25% | `a` |");
    expect(markdown).toContain("| 2 | `weak` | 25 | 100% | 25% | 0% | `b` |");
    expect(markdown).toContain("prompts were generated for this run");
    expect(markdown).toContain("- `broken` (`c`): no .skillbabel/tests.json");
    expect(markdown).toContain("- Agent: Claude Code 2.1.331, model: default.");
    expect(markdown).toContain("_Generated on 2026-11-27 with skillbabel 0.1.0._");
  });
});
