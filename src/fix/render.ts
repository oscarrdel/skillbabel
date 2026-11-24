import pc from "picocolors";
import { languageName } from "../langs.js";
import { percent } from "../report/report.js";
import type { Summary } from "../score.js";
import { charLength } from "../skill.js";
import { renderWordDiff, wordDiff } from "./diff.js";
import { overallFalseActivation } from "./judge.js";

type Colors = ReturnType<typeof pc.createColors>;

function change(c: Colors, before: number | null, after: number | null, lowerIsBetter = false) {
  if (before === null || after === null || before === after) return "";
  const better = lowerIsBetter ? after < before : after > before;
  return better ? c.green(" ▲") : c.red(" ▼");
}

function babelText(summary: Summary): string {
  return summary.babel.score === null ? "n/a" : String(summary.babel.score);
}

/** Before/after scores per language, plus Babel Score and false activations. */
export function renderComparison(before: Summary, after: Summary, color: boolean): string {
  const c = pc.createColors(color);
  const rows: Array<[string, string, string, string]> = [];
  for (const language of after.languages) {
    const previous = before.languages.find((l) => l.lang === language.lang);
    const from = previous?.activationRate ?? null;
    rows.push([
      `${language.lang.padEnd(3)}${languageName(language.lang)}`,
      percent(from),
      percent(language.activationRate),
      change(c, from, language.activationRate),
    ]);
  }
  const falseBefore = overallFalseActivation(before);
  const falseAfter = overallFalseActivation(after);
  const footer: Array<[string, string, string, string]> = [
    [
      "Babel Score",
      babelText(before),
      babelText(after),
      change(c, before.babel.score, after.babel.score),
    ],
    [
      "False activations",
      percent(falseBefore),
      percent(falseAfter),
      change(c, falseBefore, falseAfter, true),
    ],
  ];
  const width = Math.max(...[...rows, ...footer].map((row) => row[0].length));
  const line = ([label, from, to, mark]: [string, string, string, string]) =>
    `  ${label.padEnd(width)}  ${from.padStart(6)}  →  ${to.padStart(6)}${mark}`;
  return [
    c.dim(`  ${"Activation".padEnd(width)}  ${"before".padStart(6)}     ${"after".padStart(6)}`),
    ...rows.map(line),
    c.dim(`  ${"─".repeat(width + 20)}`),
    ...footer.map((row, i) => (i === 0 ? c.bold(line(row)) : line(row))),
  ].join("\n");
}

export interface FixResultView {
  before: string;
  after: string;
  rationale?: string;
  beforeSummary: Summary;
  afterSummary: Summary;
  color: boolean;
}

export function renderFixResult(view: FixResultView): string {
  const c = pc.createColors(view.color);
  const lines = [
    c.bold(`Description (${charLength(view.before)} → ${charLength(view.after)} characters)`),
    `  ${renderWordDiff(wordDiff(view.before, view.after), view.color)}`,
    "",
    renderComparison(view.beforeSummary, view.afterSummary, view.color),
  ];
  if (view.rationale) lines.push("", `${c.dim("Why:")} ${view.rationale}`);
  return `${lines.join("\n")}\n`;
}
