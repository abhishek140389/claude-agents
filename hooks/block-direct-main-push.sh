#!/usr/bin/env bash
# PreToolUse hook (Bash): blocks a direct `git push` to main/master in any
# repo. Enforces a standing rule that previously lived only in memory
# (feedback-no-direct-push-main.md) and was violated once in practice —
# this turns it into something the harness enforces every time, not
# something the agent has to remember.
#
# Bug fix (caught live, 2026-10-06): the first version scanned the WHOLE
# command string for "main"/"master", including compound commands like
# `git add ... && git commit -m "..." && git push <branch>` — if the
# commit message's own prose happened to mention "main" (e.g. "false on
# main"), that falsely matched and blocked a push to an unrelated branch.
# Only the actual `git push` invocation(s) are scanned now, isolated from
# surrounding commands first.
set -euo pipefail

input="$(cat)"
command="$(echo "$input" | jq -r '.tool_input.command // ""')"

# Isolate each individual `git push ...` invocation from the rest of a
# compound command (split on &&, ;, and newlines) — text elsewhere in the
# command (a commit message, a different git subcommand) is never scanned.
push_invocations="$(printf '%s' "$command" | tr ';&\n' '\n\n\n' | grep -E '(^|[[:space:]])git[[:space:]]+push\b' || true)"

if [ -z "$push_invocations" ]; then
  exit 0
fi

target_is_protected=0
if echo "$push_invocations" | grep -qE '(^|[[:space:]:])(main|master)([[:space:]]|$)'; then
  target_is_protected=1
fi

# A bare `git push` / `git push origin` with no explicit ref pushes the
# current branch — check what that is.
if [ "$target_is_protected" -eq 0 ] && echo "$push_invocations" | grep -qE '(^|[[:space:]])git[[:space:]]+push([[:space:]]+(origin|upstream))?[[:space:]]*$'; then
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")"
  if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
    target_is_protected=1
  fi
fi

if [ "$target_is_protected" -eq 1 ]; then
  echo "Blocked: direct push to main/master. Branch, open a PR, and get a fresh-context review first (per standing rule — violated once already this year, reverted)." >&2
  exit 2
fi

exit 0
