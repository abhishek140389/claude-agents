#!/usr/bin/env bash
# PreToolUse hook (Bash): blocks a direct `git push` to main/master in any
# repo. Enforces a standing rule that previously lived only in memory
# (feedback-no-direct-push-main.md) and was violated once in practice —
# this turns it into something the harness enforces every time, not
# something the agent has to remember.
set -euo pipefail

input="$(cat)"
command="$(echo "$input" | jq -r '.tool_input.command // ""')"

# Only look at push commands.
if ! echo "$command" | grep -qE '\bgit[[:space:]]+push\b'; then
  exit 0
fi

# Allow explicit pushes to anything that isn't main/master (feature
# branches, housekeeping branches, etc).
target_is_protected=0
if echo "$command" | grep -qE '(^|[[:space:]:])(main|master)([[:space:]]|$)'; then
  target_is_protected=1
fi

# A bare `git push` / `git push origin` with no explicit ref pushes the
# current branch — check what that is.
if [ "$target_is_protected" -eq 0 ] && echo "$command" | grep -qE '^git[[:space:]]+push([[:space:]]+(origin|upstream))?[[:space:]]*$'; then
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
