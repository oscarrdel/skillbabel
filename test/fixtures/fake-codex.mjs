// A stand-in for the `codex` CLI used by runner tests. It mimics the formats seen in Codex CLI
// 0.169: `debug prompt-input` (JSON with the skills list) and `exec --json` (JSONL events).
// The exec behavior is chosen by a keyword in the prompt (stdin).
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("codex-cli 9.9.9\n");
  process.exit(0);
}

const sandboxSkills = path.join(process.cwd(), ".agents", "skills");
const installed = fs.existsSync(sandboxSkills) ? fs.readdirSync(sandboxSkills) : [];
const userRoot = process.env.FAKE_CODEX_USER_ROOT ?? "/home/me/.agents/skills";
const systemRoot = "/home/me/.codex/skills/.system";

if (args[0] === "debug" && args[1] === "prompt-input") {
  const lines = [
    "<skills_instructions>",
    "## Skills",
    "### Skill roots",
    `- \`r0\` = \`${userRoot}\``,
    `- \`r1\` = \`${systemRoot}\``,
    `- \`r2\` = \`${sandboxSkills}\``,
    "### Available skills",
    "- skill-creator: Create or update a Codex skill. (file: r1/skill-creator/SKILL.md)",
    "- xlsx: Spreadsheets (with parentheses) of any kind. (file: r0/synced/abc/xlsx/SKILL.md)",
    // A global skill with the same name as the one under test must not hide it.
    ...installed.map((name) => `- ${name}: The global copy. (file: r0/${name}/SKILL.md)`),
    ...(process.env.FAKE_CODEX_HIDE_SKILL
      ? []
      : installed.map((name) => `- ${name}: The skill under test. (file: r2/${name}/SKILL.md)`)),
    "</skills_instructions>",
  ];
  const items = [
    { type: "additional_tools", role: "developer", tools: [] },
    {
      type: "message",
      role: "developer",
      content: [{ type: "input_text", text: lines.join("\n") }],
    },
    { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] },
  ];
  process.stdout.write(JSON.stringify(items));
  process.exit(0);
}

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const hang = () => setTimeout(() => {}, 60_000);
let prompt = "";
process.stdin.on("data", (chunk) => {
  prompt += chunk;
});
process.stdin.on("end", () => {
  if (process.env.FAKE_CODEX_LOG) {
    fs.writeFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args, prompt, installed }));
  }
  const skill = installed[0] ?? "none";
  emit({ type: "thread.started", thread_id: "t" });
  emit({ type: "turn.started" });
  if (prompt.includes("LIMIT")) {
    const message = "You’ve hit your usage limit. Try again at 2:14 AM.";
    emit({ type: "error", message });
    emit({ type: "turn.failed", error: { message } });
    process.exit(1);
  }
  if (prompt.includes("ANNOUNCE")) {
    emit({
      type: "item.completed",
      item: { id: "item_0", type: "agent_message", text: `I'll use the ${skill} skill.` },
    });
    return hang();
  }
  if (prompt.includes("READ")) {
    const command = `Get-Content -Raw '${path.join(sandboxSkills, skill, "SKILL.md")}'`;
    emit({
      type: "item.started",
      item: { id: "item_0", type: "command_execution", command, status: "in_progress" },
    });
    return hang();
  }
  emit({
    type: "item.completed",
    item: { id: "item_0", type: "agent_message", text: "Use git reset --soft HEAD~1." },
  });
  emit({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } });
  process.exit(0);
});
