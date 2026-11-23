---
name: commit-helper
description: Writes clear Conventional Commits messages from staged git changes. Use when the user asks to write, generate, or improve a commit message, or to summarize a diff for a commit.
---

# Commit Helper

Write a commit message for the changes that are currently staged.

## Steps

1. Run `git diff --staged` to see what changed. If nothing is staged, say so and stop.
2. Pick one Conventional Commits type: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci` or `chore`.
3. Add a scope in parentheses when the change is limited to one area, for example `fix(parser):`.
4. Write a subject line in the imperative mood, under 72 characters, with no trailing period.
5. Leave a blank line, then add a short body that explains *why* the change was made, wrapped at 72 characters.
6. If the change breaks backwards compatibility, add a `BREAKING CHANGE:` footer.

## Example

```
fix(auth): refresh expired tokens before retrying requests

Requests made right after a token expired failed with 401 and were
not retried. Refresh the token once and replay the request.
```
