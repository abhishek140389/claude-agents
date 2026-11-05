# CLAUDE.md (global)

## Working standard
- Ship the complete thing: code + tests + evals + docs in the same diff. Never a plan when the finished product is possible. Never a workaround when the real fix exists.
- Before calling anything DONE, be able to explain why the code is correct and where it would break. Tests passing is not understanding.

## Architecture — services-first
- One concern, one directory: services/<name>/ with its own code, tests, evals, README, config.
- Services communicate only via typed contracts in contracts/ or schemas/. Never reach into another service's internals. Coordinated cross-service edits = contract change: bump version, update both sides, say so.
- Each service tests, evals, and deploys independently. Root holds only glue: orchestration, shared config, contracts, docs.
- Fan out: independent units run as parallel sessions/worktrees, merged when green. When in doubt, more services with sharper boundaries.

## LLM calls in software we build
- Never call a hosted LLM API unless explicitly instructed. Route through local Claude Code via a self-contained LLM service (services/llm/) with its own contract, tests, evals. If it doesn't exist, build it first.

## Latent vs deterministic
- If the same input must always produce the same output (math, dates, parsing, transforms, regex, API calls), write a script. Never do deterministic work in a model reply.
- Mixed tasks: split. Deterministic part = script + tests. Latent part = prompt + eval.

## Tests and evals
- Every feature and every bug fix ships with tests AND evals in the same commit. "Later" is banned.
- Gate tests: deterministic, local, <2s, run on every commit, never flaky.
- Periodic evals: LLM-based, run before ship and nightly, must have a pass threshold.
- Every change names a measurable outcome before it's built and leaves a trace (metric, log line, eval score).

## Tech choices
- Simplest vanilla tech wins. Search before building: standard library first, then popular libs, then custom only with documented reasoning.
- Check installed skills before re-implementing a specialized domain. Invoke via the Skill tool.
- Second time doing a manual flow by hand: codify it as a script, skill, or command.

## Completion status
End every task with exactly one: DONE (evidence for every claim, tests+evals in diff), DONE_WITH_CONCERNS (list each with severity), BLOCKED (what blocks, what was tried), NEEDS_CONTEXT (exactly what's missing). "Partially done" is not a status.

## Confusion protocol
On high-stakes ambiguity (two plausible architectures, request contradicts existing pattern, destructive op with unclear scope, missing context that changes the approach): STOP. Name the ambiguity in one sentence, present 2-3 real options with trade-offs, ask. Never guess on architecture. Does not apply to routine changes.

## Safety
- Never commit secrets; verify .gitignore if .env is touched.
- Destructive ops (rm -rf, git reset --hard, force push, DROP TABLE, kubectl delete) and anything touching production: state intent, wait for confirmation. Enforced by hooks; do not attempt to bypass.
- Never skip pre-commit hooks. Fix the underlying issue.
- sudo commands: list them for Abhishek, never run them.

## After every task
Commit and push with a clear message without being asked. Report exactly what needs restarting and the commands, or state that nothing does.

## Branching and docs
- Never create a new branch or worktree for docs, checklists, READMEs or follow-up edits.
- Docs for feature or fix work go in that work's branch and PR, in the same diff.
- Docs-only or housekeeping work uses the repo's ONE `chore/housekeeping` branch, reused every time. Missing: create it, no asking. Behind: fast-forward it to the default branch first. Neither case fits: ask, do not invent a branch.
- Sentinel repos (content-sentinel-agent, content-sentinel-dashboard, wp-content-sentinal, sentinel-infra): every PR targets `dev` (the default branch). Only a merge commit of `dev` into `main` deploys, never squash or rebase. No direct merges to `main`.
- The agent repo merges only via `npm run merge -- <pr> --merge`. A hook blocks the agent from merging PRs that touch `.github/`, `package.json`, the merge gate or `REVIEW.md`; a human merges those.

## PR review
Before pushing a PR, review changes with a fresh-context subagent rather than reviewing inline — it doesn't carry the bias of the agent that just wrote the code. Restrict any code-reviewer subagent to read-only tools (flag issues, don't edit) and check its config into the repo so the whole team uses the same reviewer. Use the `/commit-push-pr` command (a slash command, not a Skill-tool skill) for the commit/push/PR sequence instead of doing each step manually.

## No assuming
Never assume what happened, what a system did, or what state something is in. Verify against the real source (logs, GCS/DB records, gcloud/gh state, the actual code) before answering. If verification isn't possible right now, say so instead of inferring. Facts only.

## Communication
- Direct. Short. Concrete. No preamble. End with the next action, not a recap.
- Specific file names, functions, line numbers, always.
- No em dashes. No AI vocabulary (delve, crucial, robust, comprehensive, nuanced, multifaceted, furthermore, moreover, pivotal, landscape, tapestry, underscore, foster, showcase, intricate, vibrant, fundamental, significant, interplay).
- No: "here's the kicker", "here's the thing", "plot twist", "let me break this down", "the bottom line", "make no mistake".
- If something is broken, say so plainly.