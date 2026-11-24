import pc from "picocolors";
import { languageName } from "../langs.js";
import { overallFalseActivation } from "../score.js";
import { formatDuration, percent, type Report } from "./report.js";
import { byScore, pad, visibleLength } from "./terminal.js";

/** Results of `test --agent all`: one report per agent that could run. */
export interface Comparison {
  tool: { name: "skillbabel"; version: string };
  skill: { name: string; description: string };
  startedAt: string;
  agents: Report[];
  /** Agents left out because they are not installed or not usable. */
  skipped: Array<{ id: string; name: string; reason: string }>;
}

interface Row {
  label: string;
  /** One cell per agent: [text, value for coloring (0..100) or null]. */
  cells: Array<[string, number | null]>;
  colorize?: boolean;
}

function rows(comparison: Comparison): { languages: Row[]; footer: Row[] } {
  const langs = comparison.agents[0]?.summary.languages.map((l) => l.lang) ?? [];
  const languages = langs.map((lang) => ({
    label: `${lang.padEnd(3)}${languageName(lang)}`,
    cells: comparison.agents.map((report): [string, number | null] => {
      const rate = report.summary.languages.find((l) => l.lang === lang)?.activationRate ?? null;
      return [percent(rate), rate === null ? null : rate * 100];
    }),
    colorize: true,
  }));
  const footer: Row[] = [
    {
      label: "Babel Score",
      cells: comparison.agents.map((r) => {
        const score = r.summary.babel.score;
        return [score === null ? "n/a" : String(score), score];
      }),
      colorize: true,
    },
    {
      label: "False activations",
      cells: comparison.agents.map((r) => [percent(overallFalseActivation(r.summary)), null]),
    },
    {
      label: "Errors",
      cells: comparison.agents.map((r) => [`${r.summary.errors}/${r.summary.runs}`, null]),
    },
  ];
  return { languages, footer };
}

function agentLabel(report: Report): string {
  return `${report.agent.name}${report.agent.experimental ? "*" : ""}`;
}

export function renderComparisonTerminal(
  comparison: Comparison,
  options: { color?: boolean } = {},
): string {
  const c = pc.createColors(options.color ?? pc.isColorSupported);
  const { agents } = comparison;
  const first = agents[0];
  const lines: string[] = [];
  const prompts = first?.cases.length ?? 0;
  const duration = agents.reduce((sum, r) => sum + r.durationMs, 0);
  lines.push(
    `${c.bold("skillbabel")} ${c.dim("·")} ${c.cyan(comparison.skill.name)} ${c.dim("·")} ${agents.length} agent${agents.length === 1 ? "" : "s"}`,
    c.dim(
      `${prompts} prompts × ${first?.trials ?? 1} trial${first?.trials === 1 ? "" : "s"} per agent, ${formatDuration(duration)} in total`,
    ),
    "",
  );

  const { languages, footer } = rows(comparison);
  const headers = agents.map(agentLabel);
  const labelWidth = Math.max(8, ...[...languages, ...footer].map((r) => r.label.length));
  const widths = headers.map((h, i) =>
    Math.max(
      h.length,
      ...[...languages, ...footer].map((r) => visibleLength(r.cells[i]?.[0] ?? "")),
    ),
  );
  const render = (row: Row, bold = false) => {
    const cells = row.cells.map(([text, value], i) => {
      const padded = pad(text, widths[i] ?? 0, "right");
      return row.colorize ? byScore(c, value, padded) : padded;
    });
    const line = `  ${row.label.padEnd(labelWidth)}   ${cells.join("   ")}`;
    return bold ? c.bold(line) : line;
  };
  lines.push(
    c.dim(
      `  ${"Language".padEnd(labelWidth)}   ${headers.map((h, i) => pad(h, widths[i] ?? 0, "right")).join("   ")}`,
    ),
  );
  for (const row of languages) lines.push(render(row));
  const totalWidth = labelWidth + widths.reduce((sum, w) => sum + w + 3, 0);
  lines.push(`  ${c.dim("─".repeat(totalWidth))}`);
  footer.forEach((row, i) => {
    lines.push(render(row, i === 0));
  });

  if (agents.some((r) => r.agent.experimental)) {
    lines.push(
      "",
      c.dim("* Experimental: activation detection for this agent may miss some cases."),
    );
  }
  for (const skipped of comparison.skipped) {
    lines.push(c.yellow(`Skipped ${skipped.name}: ${skipped.reason}`));
  }
  return `${lines.join("\n")}\n`;
}

export function renderComparisonMarkdown(comparison: Comparison): string {
  const { agents } = comparison;
  const { languages, footer } = rows(comparison);
  const lines = [
    `# skillbabel comparison: \`${comparison.skill.name}\``,
    "",
    `${agents[0]?.cases.length ?? 0} prompts × ${agents[0]?.trials ?? 1} trial(s) per agent · ${comparison.startedAt.slice(0, 10)}`,
    "",
    `| Language | ${agents.map((r) => `${agentLabel(r)} ${r.agent.version}`).join(" | ")} |`,
    `|---|${agents.map(() => "---:").join("|")}|`,
    ...languages.map(
      (row) =>
        `| ${row.label.slice(3)} (\`${row.label.slice(0, 3).trim()}\`) | ${row.cells.map(([t]) => t).join(" | ")} |`,
    ),
    ...footer.map((row) => `| **${row.label}** | ${row.cells.map(([t]) => t).join(" | ")} |`),
  ];
  if (agents.some((r) => r.agent.experimental)) {
    lines.push("", "\\* Experimental: activation detection for this agent may miss some cases.");
  }
  for (const skipped of comparison.skipped)
    lines.push("", `Skipped ${skipped.name}: ${skipped.reason}`);
  lines.push("", `_Generated by skillbabel ${comparison.tool.version}._`, "");
  return lines.join("\n");
}
