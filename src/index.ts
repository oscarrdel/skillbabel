// Programmatic API. The CLI (src/cli.ts) is built on top of these.
export { generateTests } from "./generate.js";
export { DEFAULT_LANGS, LANGUAGES, type Language } from "./langs.js";
export { renderMarkdownReport } from "./report/markdown.js";
export type { Report, ReportCase } from "./report/report.js";
export { renderTerminalReport } from "./report/terminal.js";
export {
  buildClaudeTestArgs,
  ClaudeRunner,
  ClaudeStreamDetector,
} from "./runners/claude.js";
export { claudeJsonGenerator, type JsonGenerator } from "./runners/claudeJson.js";
export { createRunner, RUNNERS } from "./runners/index.js";
export { activateWhen, type MockBehavior, MockRunner } from "./runners/mock.js";
export type {
  AgentRunner,
  RunnerInfo,
  RunRequest,
  RunResult,
  SkillUnderTest,
} from "./runners/types.js";
export {
  type BabelScore,
  computeBabelScore,
  type LanguageScore,
  type Summary,
  summarize,
} from "./score.js";
export { loadSkill, parseSkill, type Skill, validateDescription } from "./skill.js";
export { type CaseResult, runSuite } from "./suite.js";
export { parseTestsFile, readTestsFile, type TestCase, type TestsFile } from "./testsFile.js";
