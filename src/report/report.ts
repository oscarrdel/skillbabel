import type { RunResult } from "../runners/types.js";
import type { Summary } from "../score.js";
import type { CaseResult } from "../suite.js";
import type { TestCase } from "../testsFile.js";

export interface ReportCase extends TestCase {
  trials: RunResult[];
}

/** Everything a `test` run produced. Also the shape of `--json` and `.skillbabel/last-run.json`. */
export interface Report {
  tool: { name: "skillbabel"; version: string };
  skill: { name: string; description: string };
  agent: {
    id: string;
    name: string;
    version: string;
    model: string | null;
    experimental: boolean;
  };
  startedAt: string;
  durationMs: number;
  trials: number;
  summary: Summary;
  cases: ReportCase[];
}

export function toReportCases(results: readonly CaseResult[]): ReportCase[] {
  return results.map(({ case: testCase, trials }) => ({
    ...testCase,
    trials: trials.filter((trial): trial is RunResult => trial !== undefined),
  }));
}

export function percent(rate: number | null): string {
  return rate === null ? "n/a" : `${Math.round(rate * 100)}%`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

export function formatOtherSkills(otherSkills: Record<string, number>): string {
  const entries = Object.entries(otherSkills).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return "—";
  return entries.map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(", ");
}

/** Runs that went the wrong way: missed positives, false activations and errors. */
export function failures(report: Report): Array<{ testCase: ReportCase; run: RunResult }> {
  const list: Array<{ testCase: ReportCase; run: RunResult }> = [];
  for (const testCase of report.cases) {
    for (const run of testCase.trials) {
      const wrong = run.error || (testCase.kind === "positive" ? !run.activated : run.activated);
      if (wrong) list.push({ testCase, run });
    }
  }
  return list;
}
