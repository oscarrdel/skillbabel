// A stand-in for the `claude` CLI used by runner tests. It speaks the same stream-json
// event shapes as the real CLI; the behavior is chosen by a keyword in the prompt (stdin).
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("9.9.9 (Claude Code)\n");
  process.exit(0);
}

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const toolUse = (name, input) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name, input }] },
});
const hang = () => setTimeout(() => {}, 60_000);

let prompt = "";
process.stdin.on("data", (chunk) => {
  prompt += chunk;
});
process.stdin.on("end", () => {
  const skillsDir = path.join(process.cwd(), ".claude", "skills");
  const installed = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : [];
  const skill = installed[0] ?? "none";

  if (process.env.FAKE_CLAUDE_LOG) {
    const skillDir = path.join(skillsDir, skill);
    fs.writeFileSync(
      process.env.FAKE_CLAUDE_LOG,
      JSON.stringify({
        args,
        prompt,
        installed,
        files: fs.existsSync(skillDir) ? fs.readdirSync(skillDir) : [],
        skillMd: fs.existsSync(path.join(skillDir, "SKILL.md"))
          ? fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8")
          : null,
      }),
    );
  }

  if (prompt.includes("CRASH")) {
    process.stderr.write("Invalid API key · Please run /login\n");
    process.exit(1);
  }

  const visibleSkills = prompt.includes("NOT_LOADED") ? ["debug"] : [...installed, "debug"];
  emit({ type: "system", subtype: "init", cwd: process.cwd(), skills: visibleSkills });
  if (prompt.includes("NOT_LOADED")) return hang();

  if (prompt.includes("ACTIVATE")) {
    emit(toolUse("Skill", { skill }));
    return hang(); // The runner must kill us as soon as it sees the activation.
  }
  if (prompt.includes("READ_SKILL")) {
    emit(toolUse("Read", { file_path: path.join(skillsDir, skill, "SKILL.md") }));
    return hang();
  }
  if (prompt.includes("OTHER_SKILL")) {
    emit(toolUse("Skill", { skill: "debug" }));
    return hang();
  }
  if (prompt.includes("EXPLORE")) {
    for (let i = 0; i < 10; i++) emit(toolUse("Glob", { pattern: `**/*.${i}` }));
    return hang();
  }
  if (prompt.includes("HANG")) return hang();
  if (prompt.includes("API_ERROR")) {
    emit({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: "API Error: 529 Overloaded",
    });
    process.exit(1);
  }

  emit({
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "Here is how you do that." }] },
  });
  emit({
    type: "result",
    subtype: "success",
    is_error: false,
    total_cost_usd: 0.0125,
    result: "Here is how you do that.",
  });
  process.exit(0);
});
