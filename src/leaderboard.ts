import path from "node:path";
import { z } from "zod";
import { BASELINE_LANG } from "./langs.js";
import { percent, type Report } from "./report/report.js";
import { overallFalseActivation } from "./score.js";
import { errorMessage, UserError } from "./util/errors.js";

const entrySchema = z
  .object({
    /** Git URL to clone (https or ssh). */
    repo: z
      .string()
      .regex(/^(https:\/\/|git@)\S+$/, "repo must be an https:// or git@ URL")
      .optional(),
    /** Path to the skill directory: inside the repo, or on disk (relative to the list file). */
    path: z.string().min(1).optional(),
    /** Branch or tag to clone. */
    ref: z
      .string()
      .regex(/^[\w./-]+$/, "ref may only contain letters, digits, '.', '/', '_' and '-'")
      .optional(),
    /** Display name; defaults to the skill's `name`. */
    name: z.string().min(1).optional(),
  })
  .refine((entry) => entry.repo || entry.path, "each skill needs a repo, a path, or both");

const listSchema = z.union([
  z.array(entrySchema),
  z.object({ skills: z.array(entrySchema) }).transform((list) => list.skills),
]);

export type LeaderboardEntry = z.infer<typeof entrySchema>;

/** Parses the skill list. Accepts a bare array or `{ "skills": [...] }`. */
export function parseSkillList(text: string): LeaderboardEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new UserError(`The skill list is not valid JSON: ${errorMessage(error)}`);
  }
  const result = listSchema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new UserError(`The skill list is invalid:\n${problems}`);
  }
  if (result.data.length === 0) throw new UserError("The skill list is empty.");
  return result.data;
}

/** A link to the skill's source: GitHub tree URL for repos, the path for local skills. */
export function sourceLink(entry: LeaderboardEntry): string {
  if (entry.repo) {
    const github = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(entry.repo);
    const label = github?.[1] ? `${github[1]}${entry.path ? `/${entry.path}` : ""}` : entry.repo;
    const url = github?.[1]
      ? `https://github.com/${github[1]}${entry.path ? `/tree/${entry.ref ?? "HEAD"}/${entry.path}` : ""}`
      : entry.repo;
    return `[${label}](${url})`;
  }
  return `\`${(entry.path ?? "").split(path.sep).join("/")}\``;
}

export interface LeaderboardRow {
  entry: LeaderboardEntry;
  /** Skill name used in the table. */
  name: string;
  report?: Report;
  /** True when the prompts were generated for this run instead of read from the skill. */
  generatedTests?: boolean;
  /** Why the skill has no result. */
  skipped?: string;
}

function englishRate(report: Report): number | null {
  return report.summary.languages.find((l) => l.lang === BASELINE_LANG)?.activationRate ?? null;
}

/** Highest Babel Score first; skills without a score go last, then by English activation. */
export function rankRows(rows: LeaderboardRow[]): LeaderboardRow[] {
  const scored = rows.filter((row) => row.report);
  return scored.sort((a, b) => {
    const scoreA = a.report?.summary.babel.score ?? -1;
    const scoreB = b.report?.summary.babel.score ?? -1;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return (englishRate(b.report as Report) ?? -1) - (englishRate(a.report as Report) ?? -1);
  });
}

export interface LeaderboardMeta {
  version: string;
  date: string;
}

export function renderLeaderboard(rows: LeaderboardRow[], meta: LeaderboardMeta): string {
  const ranked = rankRows(rows);
  const skipped = rows.filter((row) => !row.report);
  const lines = [
    "# Babel Score leaderboard",
    "",
    "How well each skill activates when people write in languages other than English. The Babel Score is the average activation in other languages divided by the activation in English (100 means nothing is lost). Measured with skillbabel.",
    "",
    "| # | Skill | Babel Score | English | Other languages | False activations | Source |",
    "|---:|---|---:|---:|---:|---:|---|",
  ];
  ranked.forEach((row, index) => {
    const report = row.report as Report;
    const score = report.summary.babel.score;
    lines.push(
      `| ${index + 1} | \`${row.name}\`${row.generatedTests ? " \\*" : ""} | ${score ?? "n/a"} | ${percent(englishRate(report))} | ${percent(report.summary.babel.nonEnglishAverage)} | ${percent(overallFalseActivation(report.summary))} | ${sourceLink(row.entry)} |`,
    );
  });
  if (ranked.some((row) => row.generatedTests)) {
    lines.push(
      "",
      "\\* The skill has no committed `.skillbabel/tests.json`, so its prompts were generated for this run with `skillbabel init`.",
    );
  }
  if (skipped.length > 0) {
    lines.push("", "**Not measured:**", "");
    for (const row of skipped)
      lines.push(`- \`${row.name}\` (${sourceLink(row.entry)}): ${row.skipped}`);
  }

  const first = ranked[0]?.report;
  if (first) {
    const langs = first.summary.languages.map((l) => l.lang).join(", ");
    lines.push(
      "",
      "## Method",
      "",
      `- Agent: ${first.agent.name} ${first.agent.version}, model: ${first.agent.model ?? "default"}${first.agent.experimental ? " (experimental support)" : ""}.`,
      `- Languages: ${langs}. Trials per prompt: ${first.trials}.`,
      "- Each skill was copied into an empty, isolated sandbox and tested with the same prompt kinds: natural requests that should activate it, near-miss requests that should not, and mixed-language requests.",
      "- Results vary between runs; differences of a few points are noise.",
    );
  }
  lines.push("", `_Generated on ${meta.date} with skillbabel ${meta.version}._`, "");
  return lines.join("\n");
}
