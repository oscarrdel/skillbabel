# Contributing to skillbabel

Thanks for helping skills work in every language. The most useful contributions are new languages and runners for more coding agents, and both are small, self-contained changes.

## Setup

```bash
git clone <your fork> && cd skillbabel
npm install
npm test            # vitest (never calls a real agent)
npm run lint        # biome (npm run format fixes most issues)
npm run typecheck   # tsc
npm run build       # dist/ (the npm package)
npm run build:action  # action/dist/index.mjs (the GitHub Action bundle)
```

You need Node.js 22+. To try changes against a real agent, install and sign in to Claude Code, then run `node dist/cli.js test examples/commit-helper --model haiku` (cheap).

## Project layout

```
src/
  cli.ts                 commander entry point
  commands/              init, test, fix, badge (and run.ts, shared by test and fix)
  runners/
    types.ts             the AgentRunner interface
    stream.ts            shared streaming process + StreamDetector base class
    claude.ts codex.ts gemini.ts mock.ts
    index.ts             RUNNERS registry (--agent)
  fix/                   candidate writer, judge, word diff, saved proposal
  report/                terminal, Markdown and comparison renderers
  langs.ts               language registry
  generate.ts            test prompt generation for init
  score.ts gates.ts      rates, Babel Score, CI gates
  action.ts              GitHub Action
  leaderboard.ts         leaderboard parsing and rendering (scripts/leaderboard.ts runs it)
test/
  fixtures/              real agent output (scrubbed) and fake agent executables
```

## Ground rules

- **Look before you parse.** Before writing or changing a parser for an agent's output, run the agent for real (`--help` plus a real headless run) and inspect what it prints. Save real output as a fixture in `test/fixtures/`, with personal paths, emails and IDs scrubbed.
- **No network in unit tests.** Use `MockRunner` or a fake executable that speaks the agent's format (see `test/fixtures/fake-*.mjs`).
- **Keep dependencies minimal.** Runtime dependencies are commander, yaml, zod, execa and picocolors.
- **Docs come in pairs.** Code, comments and `README.md` are in English; `README.es.md` must say the same thing in Spanish.
- **Keep the action bundle in sync.** If you change anything under `src/` that the action uses, run `npm run build:action` and commit `action/dist/index.mjs`. CI fails when it is out of date.

## Adding a language

1. Add an entry to `LANGUAGES` in `src/langs.ts`:
   - `code`: the ISO 639-1 code used in `--langs` and in `tests.json`.
   - `name`: the English name (used in reports and in the generator prompt).
   - `script` (non-Latin scripts only): a regular expression that every generated prompt must match, so answers in the wrong language are rejected. Prefer `\p{Script=...}`.
   - `generatorHint` (optional): which variant or script to write, for example "Use Brazilian Portuguese".
2. Add a check to `test/langs.test.ts` if you added a `script`.
3. Generate prompts in a copy of the example skill and read them. Ideally, ask a native speaker whether they sound like something a developer would really type:
   ```bash
   cp -r examples/commit-helper /tmp/ch && node dist/cli.js init /tmp/ch --langs en,<code> --force
   ```
4. Mention any caveat in the pull request (for example, a language with several common scripts).

## Adding an agent runner

A runner is one file that implements `AgentRunner` (`src/runners/types.ts`). Look at `src/runners/claude.ts` and `src/runners/codex.ts` as templates.

1. **Research the agent.** From its `--help` and current docs: how to run it headless with structured (JSON or JSONL) output, how to send the prompt on stdin, where it looks for project skills, how to block writes and command execution, how to keep the user's own skills out, and what in its output shows that a skill was activated.
2. **Record real output** for one prompt that activates a skill and one that doesn't, and save it (scrubbed) as fixtures.
3. **Implement** `src/runners/<agent>.ts`:
   - a detector that extends `StreamDetector` and turns output lines into `activate()`, `otherSkill()`, `toolCall()`, `finished`, `agentError` or `fatalError`;
   - a runner whose `check()` finds the executable and returns its version, and whose `run()` creates a sandbox with `createSandbox()`, calls `runStreaming()`, and returns `toRunResult()`.
4. **Register** it in `RUNNERS` in `src/runners/index.ts`.
5. **Test** it with the real fixtures and a fake executable in `test/fixtures/` (spawn it with `command: process.execPath, commandArgs: [fakePath]`).
6. **Mark it `experimental = true`** until its detection has been checked against real runs, and document it in the Agents section of both READMEs.

## Good first issues

These are suggestions, not filed issues. Open an issue before starting a large one.

- **Add a language**, for example Swahili (`sw`), Urdu (`ur`), Tagalog (`tl`) or Malay (`ms`), with a native speaker's review of the generated prompts.
- **Verify the Gemini CLI runner** against real runs (it was built from Gemini CLI's source and docs) and drop its experimental flag, or fix what differs.
- **Antigravity CLI runner** (`agy`), which replaced Gemini CLI for many users in 2026.
- **`skillbabel report`**: re-render `.skillbabel/last-run.json` in the terminal, as Markdown or as JSON, without new runs.
- **Estimated cost for runs stopped early**, from the token usage in the event stream.
- **`init --append`**: add languages to an existing `tests.json` without regenerating the others.
- **HTML report** with per-prompt details.
- **Codex on Windows**: switch detection to file reads once Codex's Windows sandbox can run read-only commands.

## Pull requests

- Keep each pull request focused on one change, with tests.
- Use Conventional Commits for messages (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`).
- Make sure `npm test`, `npm run lint` and `npm run typecheck` pass. CI also runs them on Linux (Node 22, 24 and 26) and Windows.
