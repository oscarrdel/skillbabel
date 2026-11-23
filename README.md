# skillbabel

**Your agent skill works in English. Does it work in Spanish?**

Agents decide whether to activate an [Agent Skill](https://agentskills.io) by reading only the `name` and `description` in its `SKILL.md` frontmatter. Almost every description is written in English, so people who type in Spanish, Chinese or Japanese often never get the skill to activate.

skillbabel measures skill activation **per language** and gives you one number for it: the **Babel Score**.

> Status: early development (phase 1). Measuring works with Claude Code. `fix`, the GitHub Action, the badge and more agents are coming.

[Leer en español](README.es.md)

## Quick start

Requirements: Node.js 20+ and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in (`claude` on your PATH). No extra API key is needed: skillbabel drives your own Claude Code.

```bash
# From source until the first npm release
git clone <this repo> && cd skillbabel
npm install && npm run build

# 1. Write test prompts in 10 languages (editable, commit them)
node dist/cli.js init examples/commit-helper

# 2. Run them against Claude Code and get the report
node dist/cli.js test examples/commit-helper
```

Example report (Claude Code, `--model haiku`, two languages):

```
skillbabel · commit-helper · Claude Code 2.1.330 (haiku)
11 prompts × 1 trial = 11 runs in 20s

  Language      Activation            Mixed   False act.   Other skills
  en English    ███░░░░░░░  33% 1/3   —         0% 0/2     —
  ja Japanese   ████████░░  75% 3/4   1/1       0% 0/2     —
  ─────────────────────────────────────────────────────────────────────
  Babel Score  ██████████ 100/100  non-English avg 75% ÷ English 33%
```

## Commands

### `skillbabel init <skill-dir>`

Reads and validates `SKILL.md`, then asks Claude Code (`claude -p` with JSON output) to write test prompts into `<skill-dir>/.skillbabel/tests.json`. For each language you get:

- **3 positives**: requests a native speaker would really type for this task. They are not translations of the description.
- **2 negatives**: near-miss requests that must **not** activate the skill.
- **1 mixed-language positive** (non-English languages only), such as "hazme el commit message de estos cambios", because developers mix languages.

| Option | Description |
|---|---|
| `--langs es,zh,ja` | Languages to generate. Default: `en,es,pt,fr,de,zh,ja,ko,hi,ar` |
| `--model <model>` | Model Claude Code uses to write the prompts |
| `-f, --force` | Overwrite an existing `tests.json` |

`tests.json` is plain JSON. Review it, edit it and commit it so runs are reproducible.

### `skillbabel test <skill-dir>`

Runs every prompt against the agent and detects whether the skill activated. It shows how many sessions it will start and asks for confirmation first.

| Option | Description |
|---|---|
| `--langs <codes>` | Only test these languages |
| `--trials <n>` | Run each prompt n times (default 1). Activation is not deterministic, so more trials give steadier numbers |
| `--concurrency <n>` | Sessions in parallel (default 4) |
| `--timeout <seconds>` | Time limit per run (default 90) |
| `--model <model>` | Model the agent uses (default: the agent's default) |
| `-y, --yes` | Skip the confirmation |
| `--json` | Print the full report as JSON on stdout |
| `--markdown <file>` | Also write a Markdown report |
| `--min-score <n>` | Exit with code 1 if the Babel Score is below n (for CI) |
| `-v, --verbose` | List every prompt that went the wrong way |

The full result of the last run is also saved to `.skillbabel/last-run.json`, which is git-ignored.

Exit codes: `0` success, `1` Babel Score below `--min-score`, `2` usage or setup error.

## The Babel Score

```
Babel Score = average activation in non-English languages ÷ activation in English × 100   (capped at 100)
```

It answers "how much of your English activation survives in other languages?". It is relative to English on purpose: a description that fails in English should be fixed first, so if English activation is 0 the score is not computed and skillbabel tells you so.

The report also shows the **false activation** rate on negative prompts (lower is better) and any **other skill** the agent activated instead of yours.

## How it works (Claude Code)

Each run happens in a fresh temporary directory that contains only a copy of your skill in `.claude/skills/<name>/`. skillbabel starts Claude Code in headless mode and reads its streaming JSON output:

```
claude -p --output-format stream-json --verbose --no-session-persistence
       --setting-sources project --strict-mcp-config
       --permission-mode dontAsk --allowedTools Skill,Read,Glob,Grep
       --disallowedTools Bash,PowerShell,Write,Edit,NotebookEdit,Task,WebFetch,WebSearch,...
```

- The prompt is sent on stdin, so any script (CJK, Arabic, Devanagari) arrives intact.
- A run counts as **activated** when the agent calls the `Skill` tool with your skill's name or reads its `SKILL.md`. The process is stopped the moment that happens, so no tokens are spent on the actual task.
- A run also stops when another skill takes over, or after 4 tool calls without the skill, because Claude Code invokes skills before doing other work.
- Tools that write files, run commands, reach the network or spawn agents are blocked.
- If Claude Code reports a failure (API overloaded, rate limit, not signed in), the run is excluded from the percentages and shown as an error. If the first 4 runs all fail, skillbabel stops.

### Isolation and its limits

- **Your global skills and plugins are excluded.** `--setting-sources project` makes Claude Code skip `~/.claude/skills`, user settings and user-enabled plugins, while your normal sign-in keeps working. Only your skill and the skills built into Claude Code remain. Built-in skills are present for every Claude Code user, so they are realistic competition; if one wins, the report shows it under "Other skills".
- Your user-level model setting is ignored too, so runs use Claude Code's default model unless you pass `--model`.
- Admin-managed (enterprise policy) settings still apply.
- Blocking command execution changes behavior a little. For example, a model may try to run `git diff` first, fail, and answer without ever consulting the skill. Smaller models do this more often. Use `--trials` to average it out.
- Claude Code looks for `CLAUDE.md` files in parent folders of the working directory. The sandbox lives in your system temp folder, so a `CLAUDE.md` above it would be loaded.

## FAQ

**How much does it cost?** Each run is one short Claude Code session. Positive runs stop as soon as the skill activates. As a reference: with the default model (Opus 5.5), `init` for 10 languages cost about $0.22, and 23 test runs reported about $0.48 (runs stopped early don't report their cost, so the real total is somewhat higher). `--model haiku` is much cheaper. If you use a Claude subscription, runs count against your usage limits.

**What data is sent?** Your `SKILL.md` and the test prompts go to Anthropic through your own Claude Code, the same as when you use Claude Code yourself. skillbabel has no server and collects nothing.

**Why are results different between runs?** Models are not deterministic. Use `--trials 3` or more for numbers you want to compare.

## Development

```bash
npm install
npm test          # vitest
npm run lint      # biome
npm run typecheck
npm run build     # tsup → dist/
```

New agents implement the `AgentRunner` interface (`src/runners/types.ts`) in one file and are registered in `src/runners/index.ts`. Unit tests use `MockRunner` and a fake `claude` executable, so they never call a real agent.

## License

MIT
