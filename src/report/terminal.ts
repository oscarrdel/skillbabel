import pc from "picocolors";
import { languageName } from "../langs.js";
import { babelReasonText, type LanguageScore, type Tally } from "../score.js";
import { failures, formatDuration, formatOtherSkills, percent, type Report } from "./report.js";

export type Colors = ReturnType<typeof pc.createColors>;

const BAR_WIDTH = 10;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI escape codes on purpose
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;

export function visibleLength(text: string): number {
  return text.replace(ANSI_PATTERN, "").length;
}

export function pad(text: string, width: number, align: "left" | "right" = "left"): string {
  const gap = " ".repeat(Math.max(0, width - visibleLength(text)));
  return align === "left" ? text + gap : gap + text;
}

function bar(rate: number | null): string {
  if (rate === null) return "·".repeat(BAR_WIDTH);
  const filled = Math.round(rate * BAR_WIDTH);
  return "█".repeat(filled) + "░".repeat(BAR_WIDTH - filled);
}

/** Colors a "higher is better" value: green ≥ 80, yellow ≥ 50, red below. */
export function byScore(c: Colors, value: number | null, text: string): string {
  if (value === null) return c.dim(text);
  if (value >= 80) return c.green(text);
  if (value >= 50) return c.yellow(text);
  return c.red(text);
}

function fraction(tally: Tally): string {
  return `${tally.activated}/${tally.total}`;
}

function activationCell(c: Colors, score: LanguageScore): string {
  const rate = score.activationRate;
  const value = rate === null ? null : rate * 100;
  return `${byScore(c, value, bar(rate))} ${byScore(c, value, pad(percent(rate), 4, "right"))} ${c.dim(fraction(score.positives))}`;
}

function falseActivationCell(c: Colors, score: LanguageScore): string {
  const rate = score.falseActivationRate;
  const text = `${pad(percent(rate), 4, "right")} ${c.dim(fraction(score.negatives))}`;
  if (rate === null) return c.dim(text);
  return rate > 0 ? c.red(text) : text;
}

function mixedCell(c: Colors, score: LanguageScore): string {
  if (score.mixed.total === 0 && score.mixed.errors === 0) return c.dim("—");
  const value = score.mixedRate === null ? null : score.mixedRate * 100;
  return byScore(c, value, fraction(score.mixed));
}

export interface TerminalOptions {
  color?: boolean;
  verbose?: boolean;
}

export function renderTerminalReport(report: Report, options: TerminalOptions = {}): string {
  const c = pc.createColors(options.color ?? pc.isColorSupported);
  const { summary } = report;
  const anyErrors = summary.errors > 0;
  const lines: string[] = [];

  const model = report.agent.model ?? "default model";
  const prompts = report.cases.length;
  lines.push(
    `${c.bold("skillbabel")} ${c.dim("·")} ${c.cyan(report.skill.name)} ${c.dim("·")} ${report.agent.name} ${report.agent.version}${report.agent.experimental ? c.yellow(" (experimental)") : ""} ${c.dim(`(${model})`)}`,
    c.dim(
      `${prompts} prompts × ${report.trials} trial${report.trials === 1 ? "" : "s"} = ${summary.runs} runs in ${formatDuration(report.durationMs)}`,
    ),
    "",
  );

  const header = ["Language", "Activation", "Mixed", "False act.", "Other skills"];
  if (anyErrors) header.push("Errors");
  const rows = summary.languages.map((score) => {
    const row = [
      `${pad(score.lang, 3)}${languageName(score.lang)}`,
      activationCell(c, score),
      mixedCell(c, score),
      falseActivationCell(c, score),
      formatOtherSkills(score.otherSkills),
    ];
    if (anyErrors) {
      const errors = score.positives.errors + score.negatives.errors;
      row.push(errors > 0 ? c.red(String(errors)) : c.dim("0"));
    }
    return row;
  });
  const widths = header.map((title, i) =>
    Math.max(visibleLength(title), ...rows.map((row) => visibleLength(row[i] ?? ""))),
  );
  const renderRow = (cells: string[]) =>
    `  ${cells.map((cell, i) => pad(cell, widths[i] ?? 0)).join("   ")}`.trimEnd();

  lines.push(c.dim(renderRow(header)));
  for (const row of rows) lines.push(renderRow(row));
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + 3 * (widths.length - 1);
  lines.push(`  ${c.dim("─".repeat(totalWidth))}`);

  const { babel } = summary;
  if (babel.score === null) {
    lines.push(
      `  ${c.bold("Babel Score")}  ${c.dim("n/a")}  ${c.yellow(babelReasonText(babel.reason ?? "no-baseline"))}`,
    );
  } else {
    const detail = `non-English avg ${percent(babel.nonEnglishAverage)} ÷ English ${percent(babel.baselineRate)}`;
    lines.push(
      `  ${c.bold("Babel Score")}  ${byScore(c, babel.score, bar(babel.score / 100))} ${c.bold(byScore(c, babel.score, `${babel.score}/100`))}  ${c.dim(detail)}`,
    );
  }

  if (anyErrors) {
    lines.push(
      "",
      c.yellow(
        `${summary.errors} of ${summary.runs} runs failed and were left out of the rates.${options.verbose ? "" : " Use --verbose to see why."}`,
      ),
    );
  }
  if (summary.reportedCostUsd > 0) {
    lines.push(
      c.dim(
        `Cost reported by the agent: $${summary.reportedCostUsd.toFixed(2)} (runs stopped early report no cost).`,
      ),
    );
  }

  if (options.verbose) {
    const wrong = failures(report);
    if (wrong.length > 0) {
      lines.push("", c.bold("Runs that went the wrong way"));
      for (const { testCase, run } of wrong) {
        let label: string;
        if (run.error) label = c.red(`error: ${run.error}`);
        else if (testCase.kind === "positive") label = c.yellow("missed");
        else label = c.red("false activation");
        const other =
          run.otherSkills.length > 0 ? c.dim(` (used ${run.otherSkills.join(", ")})`) : "";
        lines.push(`  ${c.dim(testCase.id.padEnd(10))} ${label}${other}`, `    ${testCase.prompt}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}
