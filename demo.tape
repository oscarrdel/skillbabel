# Records docs/demo.gif with VHS (https://github.com/charmbracelet/vhs).
#
#   npm run build && mkdir -p docs && vhs demo.tape
#
# Needs vhs, ttyd and ffmpeg on PATH, plus Claude Code signed in. It makes real Claude Code
# calls with --model haiku (about 50 short sessions, a few cents). Results vary between runs;
# re-record if the take does not show a gap to fix.

Output docs/demo.gif

Require node
Require claude

Set Shell "bash"
Set FontSize 15
Set Width 1200
Set Height 720
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 35ms
Set WindowBar Colorful

# Off camera: point `skillbabel` at the local build and work on a fresh copy of the example.
Hide
Type `alias skillbabel="node $PWD/dist/cli.js"` Enter
Type "rm -rf /tmp/skillbabel-demo && mkdir -p /tmp/skillbabel-demo && cp -r examples/commit-helper /tmp/skillbabel-demo/ && cd /tmp/skillbabel-demo && rm -f commit-helper/.skillbabel/last-run*.json commit-helper/.skillbabel/fix-proposal.json && clear" Enter
Sleep 1s
Show

# The skill: an English-only description.
Type "head -4 commit-helper/SKILL.md" Sleep 300ms Enter
Sleep 2.5s

# Measure activation in four languages.
Type "skillbabel test commit-helper --langs en,es,ja,hi --model haiku --yes" Sleep 400ms Enter
Hide
Wait+Screen@300s /Babel Score/
Show
Sleep 5s

# Rewrite the description for the languages that fail (dry run: nothing is written yet).
Type "clear" Enter
Type "skillbabel fix commit-helper --langs en,es,ja,hi --model haiku --yes" Sleep 400ms Enter
Hide
Wait+Screen@900s /Dry run|No description passed|Nothing to fix/
Show
Sleep 7s
