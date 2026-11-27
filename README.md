# skillbabel

**Your agent skill works in English. Does it work in Spanish?**

skillbabel measures whether an [Agent Skill](https://agentskills.io) activates when people write to their coding agent in other languages, and rewrites the skill's description when it doesn't.

![skillbabel testing a skill in several languages, then fixing its description](docs/demo.gif)

> Status: early development. Everything works with Claude Code; support for Codex CLI and Gemini CLI is experimental. · [Leer en español](README.es.md)

## Install

```bash
npm install -g skillbabel
```

You need Node.js 22+ and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in. There is no extra API key: skillbabel drives your own Claude Code.

```bash
skillbabel init ./my-skill   # write test prompts in 10 languages (commit .skillbabel/tests.json)
skillbabel test ./my-skill   # run them against the agent and get the report
skillbabel fix  ./my-skill   # rewrite the description for the languages that fail (--write applies it)
```

## Example report

A real run of the [example skill](examples/commit-helper/SKILL.md), whose description is in English only, with Claude Code on `--model haiku` and 2 trials per prompt:

```
skillbabel · commit-helper · Claude Code 2.1.332 (haiku)
41 prompts × 2 trials = 82 runs in 1m15s

  Language        Activation            Mixed   False act.   Other skills
  en English      ██░░░░░░░░  17% 1/6   —        25% 1/4     —
  es Spanish      █████░░░░░  50% 4/8   0/2       0% 0/4     —
  pt Portuguese   ██████░░░░  63% 5/8   1/2       0% 0/4     —
  zh Chinese      ██████░░░░  63% 5/8   1/2       0% 0/4     —
  ja Japanese     ██████░░░░  63% 5/8   2/2       0% 0/4     —
  hi Hindi        █░░░░░░░░░  13% 1/8   0/2       0% 0/4     —
  ar Arabic       ████░░░░░░  38% 3/8   0/2       0% 0/4     —
  ───────────────────────────────────────────────────────────────────────
  Babel Score  ██████████ 100/100  non-English avg 48% ÷ English 17%
```

Haiku misses this skill in every language, English included. The Babel Score still reads 100 because it measures how much of the English activation survives in other languages, and English is weak here too; `--min-activation 60` would fail this run. With `--model sonnet`, or with Claude Code's default model, the same skill activated on every prompt in all seven languages.

## How it works

1. **`init`** asks Claude Code to write, for each language, 3 requests a native speaker would really type for the task, 2 near-misses that must not activate the skill, and 1 request that mixes the language with English. They are not translations of your description. They go to `.skillbabel/tests.json`: review them, edit them and commit them.
2. **`test`** copies the skill into an empty sandbox, starts the agent headless for each prompt, and watches its event stream. The moment the agent loads the skill, the run stops, so no tokens are spent on the task itself. Tools that write files or run commands are blocked, and your own global skills are left out.
3. The report shows activation per language, false activations on the near-misses, any other skill that took over, and the **Babel Score**.
4. **`fix`** gives Claude the prompts that failed and asks for a description that keeps the English core and adds short trigger phrases in the failing languages. It keeps the new description only if a new run shows it helps.

### The Babel Score

```
Babel Score = average activation in non-English languages ÷ activation in English × 100   (capped at 100)
```

It answers "how much of the English activation survives in other languages?". It is relative to English on purpose: a description that fails in English needs fixing first, so when English activation is 0 the score is not computed and skillbabel says so. Because it is relative and capped, a weak English baseline can still score 100 (see the example above). In CI, pair `--min-score` with `--min-activation`, which requires every language to reach a minimum share of activations on its own.

### Commands

**`skillbabel init <skill-dir>`** reads and validates `SKILL.md` and writes the test prompts with `claude -p` (JSON output).

<details>
<summary>Options</summary>

| Option | Description |
|---|---|
| `--langs es,zh,ja` | Languages to generate. Default: `en,es,pt,fr,de,zh,ja,ko,hi,ar` |
| `--model <model>` | Model Claude Code uses to write the prompts |
| `-f, --force` | Overwrite an existing `tests.json` |

</details>

**`skillbabel test <skill-dir>`** runs every prompt and prints the report. It says how many sessions it will start and asks first. The full result is saved to `.skillbabel/last-run.json` (`last-run-all.json` with `--agent all`), which skillbabel keeps out of git with its own `.gitignore`.

<details>
<summary>Options and exit codes</summary>

| Option | Description |
|---|---|
| `--agent <agent>` | `claude` (default), `codex`, `gemini`, or `all` to compare every installed agent. See [Agents](#agents) |
| `--langs <codes>` | Only test these languages |
| `--trials <n>` | Run each prompt n times (default 1). Activation is not deterministic, so more trials give steadier numbers |
| `--concurrency <n>` | Sessions in parallel (default 4) |
| `--timeout <seconds>` | Time limit per run (default 90) |
| `--model <model>` | Model the agent uses (default: the agent's default). With several agents: `--model claude=haiku,codex=gpt-5-mini` |
| `-y, --yes` | Skip the confirmation |
| `--json` | Print the full report as JSON |
| `--markdown <file>` | Also write a Markdown report |
| `--min-score <n>` | Exit with code 1 if the Babel Score is below n |
| `--min-activation <percent>` | Exit with code 1 if any language activates on fewer than this percent of its positive prompts |
| `-v, --verbose` | List every prompt that went the wrong way |

Exit codes: `0` success, `1` below `--min-score` or `--min-activation`, `2` usage or setup error.

</details>

**`skillbabel fix <skill-dir>`** rewrites the description:

1. Measures the current description, or reuses the last `test` run when it used the same description, agent, model and prompts.
2. Asks Claude for a new description from the current one and the prompts that failed.
3. Rejects candidates longer than 1024 characters, with XML tags, or with wording lifted from the test prompts (4+ consecutive words, or 8+ characters in Chinese, Japanese or Thai), so the description cannot memorize the test.
4. Runs every prompt again and accepts the candidate only if non-English activation improves, English does not get worse and false activations do not rise. Otherwise the reasons go back to Claude, up to 3 attempts.

By default it is a dry run: it prints a word diff and the before/after scores, and saves the proposal. The same command with `--write` applies it without new runs, changing only the `description` value in `SKILL.md`. A real run (haiku, five languages):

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

<details>
<summary>Options and exit codes</summary>

| Option | Description |
|---|---|
| `--write` | Write the accepted description to `SKILL.md` |
| `--attempts <n>` | Candidates to test, 1 to 3 (default 3) |
| `--writer-model <model>` | Model Claude Code uses to write the descriptions |
| `--fresh` | Ignore the saved baseline and proposal, and measure again |
| `-v, --verbose` | Print each candidate description |
| `--agent`, `--langs`, `--trials`, `--concurrency`, `--timeout`, `--model`, `-y` | Same as in `test` (one agent at a time) |

Exit codes: `0` a better description was found (or nothing needed fixing), `1` no candidate passed, `2` usage or setup error.

</details>

**`skillbabel badge <skill-dir>`** prints a [shields.io](https://shields.io) badge with the score of the last run, colored from red (below 30) to bright green (90+). `--link <url>` makes it a link.

```bash
$ skillbabel badge examples/commit-helper
![babel score 87](https://img.shields.io/badge/%F0%9F%8C%8D%20babel%20score-87-green)
```

### Detection and isolation (Claude Code)

Each run happens in a new temporary folder that holds only a copy of the skill in `.claude/skills/<name>/`:

```
claude -p --output-format stream-json --verbose --no-session-persistence
       --setting-sources project --strict-mcp-config --exclude-dynamic-system-prompt-sections
       --permission-mode dontAsk --allowedTools Skill,Read,Glob,Grep
       --disallowedTools Bash,PowerShell,Write,Edit,NotebookEdit,Task,WebFetch,WebSearch,...
```

- The prompt goes on stdin, so every script (CJK, Arabic, Devanagari) arrives intact.
- A run counts as activated when the agent calls the `Skill` tool with your skill's name or reads its `SKILL.md`. It also stops when another skill takes over, or after 4 tool calls without the skill.
- `--setting-sources project` leaves out `~/.claude/skills`, your user settings and your plugins, while your sign-in keeps working. The skills built into Claude Code stay: every user has them, so they are fair competition, and the report names them when they win.
- Runs that fail (API overloaded, rate limit, not signed in) are left out of the percentages and reported as errors. If the first 4 runs all fail, skillbabel stops.

### Agents

| Agent | `--agent` | Status | Skill folder in the sandbox | Activation signal |
|---|---|---|---|---|
| Claude Code | `claude` | Stable | `.claude/skills/` | `Skill` tool call, or a read of `SKILL.md` |
| Codex CLI | `codex` | Experimental | `.agents/skills/` | A command that reads `SKILL.md`, or a reply that names the skill |
| Gemini CLI | `gemini` | Experimental | `.gemini/skills/` | `activate_skill` tool call, or a read of `SKILL.md` |

`--agent all` runs the same prompts against every installed agent, skips the ones that are missing or not signed in, and prints one column per agent:

```
  Language            Claude Code   Codex CLI*
  en English                 100%         100%
  es Spanish                 100%         100%
  ja Japanese                100%         100%
  ────────────────────────────────────────────
  Babel Score                 100          100
  False activations            0%           0%
```

<details>
<summary>Codex CLI details</summary>

- Runs `codex exec --json --ephemeral --skip-git-repo-check --ignore-user-config --sandbox read-only`, with the prompt on stdin. Sign in first with `codex login` (or set `CODEX_API_KEY`).
- **Isolation.** Codex also loads skills from `~/.agents/skills`, admin folders and plugins. Before the first run, skillbabel reads the skill list Codex would show the model (`codex debug prompt-input`, which makes no model call) and disables every user, admin and plugin skill by its exact `SKILL.md` path. Codex's bundled system skills stay. Disabling by path keeps your sandboxed skill even when you also have a global copy with the same name.
- **Detection.** The model opens `SKILL.md` with a shell command, so a command that reads `<skill>/SKILL.md` counts as activation. Codex's instructions also tell the model to announce a skill the first time it uses it, so a reply that names the skill counts too. On Windows, Codex's read-only sandbox blocks every command, so the announcement is the only visible signal. That part is a heuristic, which is why Codex is experimental.
- Each Codex session sends about 70,000 input tokens (mostly cached), so runs are slower and heavier than Claude Code's. On a ChatGPT plan they count against your Codex limits; when you hit one, skillbabel stops that agent and keeps the others.

</details>

<details>
<summary>Gemini CLI details</summary>

- Runs `gemini --output-format stream-json --approval-mode plan --skip-trust --extensions none`, with the prompt on stdin. Plan mode is Gemini CLI's read-only mode; `--skip-trust` is needed because Gemini CLI only loads workspace skills in trusted folders.
- **Isolation.** Your own skills in `~/.gemini/skills` and `~/.agents/skills` are disabled by name in the sandbox's `.gemini/settings.json` (`skills.disabled`), and extensions are off.
- **Detection.** An `activate_skill` call with the skill's name (field names taken from Gemini CLI's source), or a `read_file` of its `SKILL.md`.
- Needs `GEMINI_API_KEY` or a cached Google sign-in. This runner was built from Gemini CLI's help, source and docs and tested against a fake that speaks its event format, but not yet against real runs. Google replaced Gemini CLI with Antigravity CLI for free and Google One users in June 2026.

</details>

### GitHub Action

Fail a pull request when the score drops. Generate `tests.json` locally with `skillbabel init` and commit it first; the action only runs the tests, so results stay comparable.

```yaml
name: skillbabel
on: pull_request

jobs:
  babel:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: OWNER/skillbabel@v1   # replace OWNER with the repository owner
        with:
          skill-dir: skills/commit-helper
          langs: en,es,zh,ja
          min-score: 80
          min-activation: 60
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Add your Anthropic API key as a repository secret named `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions); with a Claude subscription you can pass `claude-code-oauth-token` instead (`claude setup-token`). The action runs on `node24`, installs Claude Code on Linux and macOS runners when it is missing, writes the report to the job summary, and sets the outputs `babel-score`, `badge` and `report`.

<details>
<summary>Inputs</summary>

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
| `claude-code-oauth-token` | Subscription token, instead of the key |
| `claude-code-version` | Version to install if missing: a number, `stable` (default) or `latest` |

</details>

### Leaderboard

`scripts/leaderboard.ts` measures a list of skills you choose (git repos or local folders) and writes `LEADERBOARD.md`, ranked by Babel Score. It copies every skill to a temporary folder first and never scrapes marketplaces.

```bash
npm run leaderboard -- skills.json --langs en,es,zh,ja --model haiku
```

See [`scripts/leaderboard.example.json`](scripts/leaderboard.example.json) for the list format.

## Why this matters

- **Skills are chosen before they are read.** An agent decides whether to load a skill from its name and description alone. If the description doesn't match how the user asks, the skill never loads, and nothing tells the user or the author. The user simply concludes the agent can't do it.
- **Descriptions are English; requests often aren't.** Almost every published skill describes itself in English, while many developers talk to their agent in their own language and mix in English technical words.
- **It depends on the skill and on the model.** In our runs, the example skill activated on every prompt in seven languages with Claude Sonnet and Opus, and on 13% to 63% of prompts with Haiku, depending on the language. You can't tell where your skill stands without measuring, and measuring costs cents.
- **The fix is usually small.** A few short phrases in the languages that fail, kept only when a new run shows they help without pulling in unrelated requests.

## FAQ

**How much does it cost?** Each prompt is one short agent session, and prompts that activate the skill stop early. From our runs with Claude Code: `init` for 10 languages costs about $0.20 with the default model; a full `test` of 59 prompts costs roughly $1.50 to $2.50 with the default model (Opus) and under $0.15 with `--model haiku`. Multiply by `--trials`. `fix` runs the suite up to 4 times plus up to 3 short writing calls (about $0.03 to $0.05 each). On a Claude subscription, runs count against your usage limits instead.

**What data is sent?** Your `SKILL.md` and the test prompts go to the model provider through your own agent CLI, the same as when you use it yourself. skillbabel has no server and collects nothing.

**What are the limits?**
- Blocking command execution changes behavior a little: a model may try to run `git diff` first, fail, and answer without ever consulting the skill. Smaller models do this more often. `--trials` averages it out.
- `fix` is judged on the same prompts it saw, so its score is optimistic. For an independent check, commit your `tests.json`, generate new prompts with `init --force`, and run `test` again.
- Claude Code reads `CLAUDE.md` files from parent folders of the working directory; the sandbox lives in your system temp folder, so one above it would be loaded. Admin-managed settings also still apply.
- Your user-level model setting is ignored, so runs use the agent's default model unless you pass `--model`.
- Codex and Gemini support is experimental (see [Agents](#agents)).

**Why do results change between runs?** Models are not deterministic. Use `--trials 3` or more for numbers you want to compare.

## Contributing

Contributions are welcome, especially new languages and new agent runners. See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the project layout and a list of good first issues.

```bash
npm install
npm test && npm run lint && npm run typecheck
```

## License

[MIT](LICENSE)
