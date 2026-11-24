# skillbabel

**Your agent skill works in English. Does it work in Spanish?**

Agents decide whether to activate an [Agent Skill](https://agentskills.io) by reading only the `name` and `description` in its `SKILL.md` frontmatter. Almost every description is written in English, so people who type in Spanish, Chinese or Japanese often never get the skill to activate.

skillbabel measures skill activation **per language** and gives you one number for it: the **Babel Score**.

> Status: early development. Measuring, fixing, the badge and the GitHub Action work with Claude Code. More agents are coming.

[Leer en español](README.es.md)

## Quick start

Requirements: Node.js 22+ and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in (`claude` on your PATH). No extra API key is needed: skillbabel drives your own Claude Code.

```bash
# From source until the first npm release
git clone <this repo> && cd skillbabel
npm install && npm run build

# 1. Write test prompts in 10 languages (editable, commit them)
node dist/cli.js init examples/commit-helper

# 2. Run them against Claude Code and get the report
node dist/cli.js test examples/commit-helper

# 3. Rewrite the description for the languages that fail (dry run; add --write to apply)
node dist/cli.js fix examples/commit-helper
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
| `--agent <agent>` | `claude` (default), `codex`, `gemini`, or `all` to compare every installed agent side by side. See [Agents](#agents) |
| `--langs <codes>` | Only test these languages |
| `--trials <n>` | Run each prompt n times (default 1). Activation is not deterministic, so more trials give steadier numbers |
| `--concurrency <n>` | Sessions in parallel (default 4) |
| `--timeout <seconds>` | Time limit per run (default 90) |
| `--model <model>` | Model the agent uses (default: the agent's default). With several agents, pick one per agent: `--model claude=haiku,codex=gpt-5-mini` |
| `-y, --yes` | Skip the confirmation |
| `--json` | Print the full report as JSON on stdout |
| `--markdown <file>` | Also write a Markdown report |
| `--min-score <n>` | Exit with code 1 if the Babel Score is below n (for CI) |
| `--min-activation <percent>` | Exit with code 1 if any language activates on fewer than this percent of its positive prompts |
| `-v, --verbose` | List every prompt that went the wrong way |

The full result of the last run is also saved to `.skillbabel/last-run.json` (`last-run-all.json` for `--agent all`). skillbabel adds a `.skillbabel/.gitignore` so those files (and the `fix` proposal) stay out of git.

Exit codes: `0` success, `1` below `--min-score` or `--min-activation`, `2` usage or setup error.

### `skillbabel fix <skill-dir>`

Rewrites the `description` so the skill activates in the languages where it fails, and checks the result with a new run:

1. Measures the current description, or reuses `.skillbabel/last-run.json` when it was made with the same description, agent, model and prompts.
2. Gives Claude Code the current description and the prompts that failed, and asks for a new description that keeps the English core and adds short trigger phrases in the failing languages.
3. Validates the candidate: at most 1024 characters, no XML tags, and no wording lifted from the test prompts (4 or more consecutive words, or 8 or more characters in Chinese, Japanese or Thai). Otherwise the description could memorize the test.
4. Runs every prompt again. The candidate is accepted only if non-English activation improves, English does not get worse, and false activations do not increase. If it fails, the reasons go back to Claude for the next try, up to 3 attempts.

By default `fix` is a dry run. It prints a word diff and the before/after scores, and saves the accepted description to `.skillbabel/fix-proposal.json`. Run the same command with `--write` to apply it to `SKILL.md` without any new runs. Only the `description` value changes; the rest of the file stays byte for byte.

```
Description (176 → 596 characters)
  Writes clear Conventional Commits messages from staged git changes. Use when … for a commit.{+ Also use
  for requests in other languages, e.g. es: "mensaje de commit", "redactar el commit"; ja: "コミットメッセージ",
  "件名と本文"; hi: "कमिट मैसेज"; ar: "رسالة commit", … +}

  Activation         before      after
  en English            67%  →     67%
  es Spanish            50%  →     75% ▲
  ja Japanese           75%  →    100% ▲
  hi Hindi              50%  →     75% ▲
  ar Arabic             50%  →    100% ▲
  ─────────────────────────────────────
  Babel Score            84  →    100 ▲
  False activations      0%  →     0%
```

| Option | Description |
|---|---|
| `--write` | Write the accepted description to `SKILL.md` |
| `--attempts <n>` | Candidates to test, 1 to 3 (default 3) |
| `--writer-model <model>` | Model Claude Code uses to write the descriptions |
| `--fresh` | Ignore the saved baseline and proposal, and measure again |
| `-v, --verbose` | Print each candidate description |
| `--agent`, `--langs`, `--trials`, `--concurrency`, `--timeout`, `--model`, `-y` | Same as in `test` |

Exit codes: `0` a better description was found (or nothing needed fixing), `1` no candidate passed, `2` usage or setup error.

The candidate is judged on the same prompts the writer saw, so the score after `fix` is optimistic. For an independent check, commit your `tests.json`, generate new prompts with `skillbabel init <skill-dir> --force`, and run `test` again.

### `skillbabel badge <skill-dir>`

Prints the Markdown for a [shields.io](https://shields.io) badge with the Babel Score of the last `test` run, for your skill's README:

```bash
$ skillbabel badge examples/commit-helper
![babel score 87](https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-87-green)
```

The color goes from red (below 30) through orange, yellow and yellow-green to green (80+) and bright green (90+). `--link <url>` wraps the badge in a link. If `SKILL.md` changed since the last run, `badge` warns you to run `test` again.

## GitHub Action

Run skillbabel on every pull request and fail it when the Babel Score drops below a threshold. Generate `tests.json` locally with `skillbabel init` and commit it first: the action only runs the tests, so results stay comparable between runs.

```yaml
name: skillbabel
on: pull_request

jobs:
  babel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: OWNER/skillbabel@v1   # replace OWNER with the repository owner
        id: babel
        with:
          skill-dir: skills/commit-helper
          langs: en,es,zh,ja
          min-score: 80
          min-activation: 60
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Add your Anthropic API key as a repository secret named `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions). With a Claude subscription you can pass `claude-code-oauth-token` instead (create one with `claude setup-token`). The action installs Claude Code on Linux and macOS runners if it is missing; on Windows, install it in an earlier step.

| Input | Description |
|---|---|
| `skill-dir` | Directory with `SKILL.md` and `.skillbabel/tests.json` (required) |
| `langs` | Languages to test, e.g. `en,es,zh`. Default: all in `tests.json` |
| `min-score` | Fail the step below this Babel Score. Empty: only report |
| `min-activation` | Fail the step when any language activates on fewer than this percent of its positive prompts |
| `model` | Model Claude Code uses, e.g. `haiku`. Default: Claude Code's default |
| `trials` | Runs per prompt (default 1) |
| `concurrency` | Sessions in parallel (default 4) |
| `anthropic-api-key` | API key, from a secret |
| `claude-code-oauth-token` | Subscription token, as an alternative to the key |
| `claude-code-version` | Version to install if missing: a number, `stable` (default) or `latest` |

Outputs: `babel-score`, `badge` (Markdown) and `report` (path to the JSON report). The full Markdown report also appears in the job summary.

**Cost.** Each prompt is one short Claude Code session billed to your API key. From our own runs: the 59 default prompts cost roughly **$1.50 to $2.50 with the default model** (Opus 5.5) and **under $0.15 with `model: haiku`**. Multiply by `trials`. Prompts that activate the skill stop early and cost less than the ones that don't. These are estimates; check your usage in the Anthropic Console.

## The Babel Score

```
Babel Score = average activation in non-English languages ÷ activation in English × 100   (capped at 100)
```

It answers "how much of your English activation survives in other languages?". It is relative to English on purpose: a description that fails in English should be fixed first, so if English activation is 0 the score is not computed and skillbabel tells you so.

Because it is relative and capped at 100, a weak English baseline can still score 100: 33% in English and 50% in Spanish gives a perfect score. In CI, combine `--min-score` with `--min-activation`, which requires every language to reach a minimum share of activations on its own.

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

## Agents

| Agent | `--agent` | Status | Skill folder in the sandbox | Activation signal |
|---|---|---|---|---|
| Claude Code | `claude` | Stable | `.claude/skills/` | `Skill` tool call, or a read of `SKILL.md` |
| Codex CLI | `codex` | Experimental | `.agents/skills/` | A command that reads `SKILL.md`, or a reply that names the skill |
| Gemini CLI | `gemini` | Experimental | `.gemini/skills/` | `activate_skill` tool call, or a read of `SKILL.md` |

`--agent all` runs the same prompts against every installed agent, skips the ones that are missing or not signed in, and prints one column per agent:

```
  Language            Claude Code   Codex CLI*
  en English                 100%        100%
  es Spanish                 100%        100%
  ────────────────────────────────────────────
  Babel Score                 100         100
  False activations            0%          0%
  Errors                     0/11        0/11
```

`fix` works with one agent at a time.

### Codex CLI (experimental)

- Runs `codex exec --json --ephemeral --skip-git-repo-check --ignore-user-config --sandbox read-only`, with the prompt on stdin. Sign in first with `codex login` (or set `CODEX_API_KEY`).
- **Isolation.** Codex also loads skills from `~/.agents/skills`, admin folders and plugins. Before the first run, skillbabel reads the skill list Codex would show the model (`codex debug prompt-input`, which makes no model call) and disables every user, admin and plugin skill by its exact `SKILL.md` path. Codex's bundled system skills stay, like Claude Code's built-ins. Disabling by path keeps your sandboxed skill even when you also have a global copy with the same name.
- **Detection.** Codex lists skills with their `SKILL.md` path and the model opens the file with a shell command, so a command that reads `<skill>/SKILL.md` counts as activation. Codex's instructions also tell the model to announce a skill the first time it uses it, so a reply that names the skill counts too. On Windows, Codex's read-only sandbox blocks every command, so the announcement is the only visible signal there. That part is a heuristic, which is why Codex is marked experimental.
- Each Codex session sends about 70,000 input tokens (most of them cached), so runs are slower and heavier than Claude Code's. On a ChatGPT plan they count against your Codex usage limits; when you hit the limit, skillbabel stops that agent.

### Gemini CLI (experimental)

- Runs `gemini --output-format stream-json --approval-mode plan --skip-trust --extensions none`, with the prompt on stdin. Plan mode is Gemini CLI's read-only mode; `--skip-trust` is needed because Gemini CLI only loads workspace skills in trusted folders.
- **Isolation.** Your own skills in `~/.gemini/skills` and `~/.agents/skills` are disabled by name through the sandbox's `.gemini/settings.json` (`skills.disabled`). Extensions are turned off.
- **Detection.** A call to the `activate_skill` tool with the skill's name (field names taken from Gemini CLI's source), or a `read_file` of its `SKILL.md`.
- Needs `GEMINI_API_KEY` (or a cached Google sign-in). This runner was built from Gemini CLI's help, source code and documentation, and tested against a fake that speaks its event format, but not yet against real runs. Note that Google replaced Gemini CLI with Antigravity CLI for free and Google One users in June 2026.

## FAQ

**How much does it cost?** Each run is one short Claude Code session. Positive runs stop as soon as the skill activates. As a reference: with the default model (Opus 5.5), `init` for 10 languages cost about $0.22, and 23 test runs reported about $0.48 (runs stopped early don't report their cost, so the real total is somewhat higher). `--model haiku` is much cheaper. `fix` starts up to 4 full runs (baseline plus 3 attempts; the baseline is skipped when the last `test` run can be reused) and up to 3 short calls to write descriptions, which cost about $0.03 to $0.05 each with the default model. If you use a Claude subscription, runs count against your usage limits.

**What data is sent?** Your `SKILL.md` and the test prompts go to Anthropic through your own Claude Code, the same as when you use Claude Code yourself. skillbabel has no server and collects nothing.

**Why are results different between runs?** Models are not deterministic. Use `--trials 3` or more for numbers you want to compare.

## Development

```bash
npm install
npm test          # vitest
npm run lint      # biome
npm run typecheck
npm run build     # tsup → dist/ (the npm package)
npm run build:action  # tsup → action/dist/index.mjs (commit it; CI checks it is up to date)
```

New agents implement the `AgentRunner` interface (`src/runners/types.ts`) in one file and are registered in `src/runners/index.ts`. Unit tests use `MockRunner` and a fake `claude` executable, so they never call a real agent.

## License

MIT
