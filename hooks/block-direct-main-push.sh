#!/usr/bin/env bash
# PreToolUse hook (Bash): blocks a direct `git push` to main/master in any
# repo. This path is what settings.json runs; the logic and its tests live in
# block-direct-main-push.mjs / .test.mjs (rewritten 2026-12-06: the old regex
# missed HEAD:refs/heads/main, +main, a bare --force on main, --all/--mirror
# and a branch whose push target is main). Fails closed: exit 2 blocks.
command -v node >/dev/null 2>&1 || { echo "Blocked: node is missing, so the main-push check can't run." >&2; exit 2; }
node "$(dirname "$0")/block-direct-main-push.mjs"
status=$?
[ "$status" -eq 0 ] || [ "$status" -eq 2 ] || { echo "Blocked: the main-push check crashed (exit $status)." >&2; exit 2; }
exit "$status"
