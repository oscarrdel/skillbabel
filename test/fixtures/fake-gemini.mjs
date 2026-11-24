// A stand-in for the `gemini` CLI used by runner tests. It speaks Gemini CLI's stream-json
// event shapes (packages/core/src/output/types.ts); behavior is chosen by a keyword in the prompt.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("9.9.9\n");
  process.exit(0);
}

const emit = (event) =>
  process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), ...event })}\n`);
const hang = () => setTimeout(() => {}, 60_000);
let prompt = "";
process.stdin.on("data", (chunk) => {
  prompt += chunk;
});
process.stdin.on("end", () => {
  const skillsDir = path.join(process.cwd(), ".gemini", "skills");
  const installed = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : [];
  const settingsFile = path.join(process.cwd(), ".gemini", "settings.json");
  if (process.env.FAKE_GEMINI_LOG) {
    fs.writeFileSync(
      process.env.FAKE_GEMINI_LOG,
      JSON.stringify({
        args,
        prompt,
        installed,
        settings: fs.existsSync(settingsFile)
          ? JSON.parse(fs.readFileSync(settingsFile, "utf8"))
          : null,
      }),
    );
  }
  if (prompt.includes("NO_AUTH")) {
    process.stderr.write("Please set an Auth method or GEMINI_API_KEY.\n");
    process.exit(41);
  }
  const skill = installed[0] ?? "none";
  emit({ type: "init", session_id: "s", model: "gemini-test" });
  emit({ type: "message", role: "user", content: prompt });
  if (prompt.includes("ACTIVATE")) {
    emit({
      type: "tool_use",
      tool_name: "activate_skill",
      tool_id: "t1",
      parameters: { name: skill },
    });
    return hang();
  }
  if (prompt.includes("OTHER")) {
    emit({
      type: "tool_use",
      tool_name: "activate_skill",
      tool_id: "t1",
      parameters: { name: "pdf" },
    });
    return hang();
  }
  emit({ type: "message", role: "assistant", content: "Use git reset.", delta: true });
  emit({ type: "result", status: "success", stats: { total_tokens: 10 } });
  process.exit(0);
});
