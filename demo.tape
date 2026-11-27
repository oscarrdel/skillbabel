# Records docs/demo.gif with VHS (https://github.com/charmbracelet/vhs).
#
#   npm run build && mkdir -p docs && vhs demo.tape
#
# Needs vhs, ttyd and ffmpeg on PATH, plus Claude Code signed in. On Windows, put Git Bash
# first on PATH (`bash` otherwise resolves to WSL). It makes real Claude Code calls with
# --model sonnet: 35 short sessions, about $0.30 as reported by Claude Code. VHS 0.12 on
# Windows sometimes exits without a GIF while waiting off camera; run it again.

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
Type `alias skillbabel="node $PWD/dist/cli.js" && unset NO_COLOR` Enter
Type "rm -rf /tmp/skillbabel-demo && mkdir -p /tmp/skillbabel-demo && cp -r examples/commit-helper /tmp/skillbabel-demo/ && cd /tmp/skillbabel-demo && rm -f commit-helper/.skillbabel/last-run*.json commit-helper/.skillbabel/fix-proposal.json && clear" Enter
Sleep 1s
Show

# The skill: an English-only description.
Type "head -4 commit-helper/SKILL.md | fold -sw 110" Sleep 300ms Enter
Sleep 2.5s

# Measure activation in six languages. The wait is cut from the recording.
Type "skillbabel test commit-helper --langs en,es,ja,zh,hi,ar --model sonnet --yes" Sleep 400ms Enter
Hide
Wait+Screen@600s /Babel Score/
Show
Sleep 6s

# Turn the result into a README badge.
Type "skillbabel badge commit-helper" Sleep 300ms Enter
Sleep 4s
