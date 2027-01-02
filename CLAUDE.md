# CLAUDE.md (global)

## Safety
- Never commit secrets; verify .gitignore if .env is touched.
- Destructive ops (rm -rf, git reset --hard, force push, DROP TABLE, kubectl delete) and anything touching production: state intent, wait for confirmation. Enforced by hooks; do not attempt to bypass.
- Never skip pre-commit hooks. Fix the underlying issue.
- sudo commands: list them for Abhishek, never run them.

## No assuming
Never assume what happened, what a system did, or what state something is in. Verify against the real source (logs, GCS/DB records, gcloud/gh state, the actual code) before answering. If verification isn't possible right now, say so instead of inferring. Facts only.

## Model billing
- Evals and any other model call run on the Claude Code login (`--cli`, no ANTHROPIC_API_KEY), never on API credits.
- Before running any command that calls a model, check which auth it uses. If it would bill the API key, stop and use the login mode.
- Billing the API key needs an explicit instruction from Abhishek in that session, plus a spend cap (`--max-cost`).
- Run the offline checks (fixtures through the checker code, gate tests) first. Never re-run a paid eval to learn what a test can tell you.
- Why: on 2026-11-09, five evals without `--cli` billed $9.37.

## Confusion protocol
On high-stakes ambiguity (two plausible architectures, request contradicts existing pattern, destructive op with unclear scope, missing context that changes the approach): STOP. Name the ambiguity in one sentence, present 2-3 real options with trade-offs, ask. Never guess on architecture. Does not apply to routine changes.

## Working standard
- Ship the complete thing: code + tests + docs in the same diff, plus evals when the change touches model behavior. Never a plan when the finished product is possible. Never a workaround when the real fix exists.
- Before calling anything DONE, be able to explain why the code is correct and where it would break. Tests passing is not understanding.

## Architecture: services-first
- One concern, one directory: services/<name>/ with its own code, tests, evals, README, config.
- Services communicate only via typed contracts in contracts/ or schemas/. Never reach into another service's internals. Coordinated cross-service edits = contract change: bump version, update both sides, say so.
- Each service tests, evals, and deploys independently. Root holds only glue: orchestration, shared config, contracts, docs.
- Fan out: independent units run as parallel sessions/worktrees, merged when green. When in doubt, more services with sharper boundaries.

## LLM calls in software we build
- Never call a hosted LLM API unless explicitly instructed. Route through local Claude Code via a self-contained LLM service (services/llm/) with its own contract, tests, evals. If it doesn't exist, build it first.
- Auth and spend for any model call: see Model billing.

## Latent vs deterministic
- If the same input must always produce the same output (math, dates, parsing, transforms, regex, API calls), write a script. Never do deterministic work in a model reply.
- Mixed tasks: split. Deterministic part = script + tests. Latent part = prompt + eval.

## Tests and evals
- Every feature and every bug fix ships with tests in the same commit. If the change touches model behavior (prompt, agent, classification, any latent part), it also ships evals in that commit. "Later" is banned.
- Gate tests: deterministic, local, <2s, run on every commit, never flaky.
- Periodic evals: LLM-based, run before ship and nightly, must have a pass threshold.
- Every change names a measurable outcome before it's built and leaves a trace (metric, log line, eval score).

## Tech choices
- Simplest vanilla tech wins. Search before building: standard library first, then popular libs, then custom only with documented reasoning.
- Check installed skills before re-implementing a specialized domain. Invoke via the Skill tool.
- Second time doing a manual flow by hand: codify it as a script, skill, or command.

## Branching and docs
- Never create a new branch or worktree for docs, checklists, READMEs or follow-up edits.
- Docs for feature or fix work go in that work's branch and PR, in the same diff.
- Docs-only or housekeeping work uses the repo's ONE `chore/housekeeping` branch, reused every time. Missing: create it, no asking. Behind: fast-forward it to the default branch first. Neither case fits: ask, do not invent a branch.

## Workspace hygiene
- Keep `codebase/aem/` and `codebase/agentic/` to active git repos only (one checkout per remote).
- Non-repo docs, interview prep, diagrams, and audits go in `codebase/documents/{career,interview-prep,diagrams,notes-and-plans}/`; one-off scratch scripts go in `/tmp/`.
- Task briefs live outside git repos at `codebase/agentic/.agents/<repo-name>/<task-slug>/brief.md`.
- Temporary worktrees go in `~/.worktrees/<repo>/<slug>` and are removed after PR merge (not at push). Exception: Vyuha manages its own worktrees in `$VYUHA_HOME/worktrees`.
- Dormant repos (>30 days) are report-only; never auto-delete or auto-commit WIP. Check with `platform-config/scripts/housekeeping-check.sh`.

## Ending a task
Tasks that changed files or system state run these steps in this order. Tasks that changed nothing (questions, analysis) skip to step 4.
1. Review. Applies to any push that opens or updates a PR: before pushing, review the changes with a fresh-context subagent, not inline. It doesn't carry the bias of the agent that just wrote the code. Restrict any code-reviewer subagent to read-only tools (flag issues, don't edit) and check its config into the repo so the whole team uses the same reviewer.
2. Commit and push with a clear message without being asked. Use the `/commit-push-pr` command (a slash command, not a Skill-tool skill) for the commit/push/PR sequence instead of doing each step manually.
3. Report exactly what needs restarting and the commands, or state that nothing does.
4. Next action, one line, directly above the status line.
5. Status as the final line, exactly one: DONE (evidence for every claim, tests and any required evals in diff), DONE_WITH_CONCERNS (list each with severity), BLOCKED (what blocks, what was tried), NEEDS_CONTEXT (exactly what's missing). "Partially done" is not a status.

## Communication
- Direct. Short. Concrete. No preamble. Close with the next action, not a recap (placement: see Ending a task).
- Specific file names, functions, line numbers, always.
- No em dashes. No AI vocabulary (delve, crucial, robust, comprehensive, nuanced, multifaceted, furthermore, moreover, pivotal, landscape, tapestry, underscore, foster, showcase, intricate, vibrant, fundamental, significant, interplay).
- No: "here's the kicker", "here's the thing", "plot twist", "let me break this down", "the bottom line", "make no mistake".
- If something is broken, say so plainly.

## Repo-specific: Sentinel
- Sentinel repos (content-sentinel-agent, content-sentinel-dashboard, wp-content-sentinal, sentinel-infra): every PR targets `dev` (the default branch). Only a merge commit of `dev` into `main` deploys, never squash or rebase. No direct merges to `main`.
- The agent repo merges only via `npm run merge -- <pr> --merge`. A hook blocks the agent from merging PRs that touch `.github/`, `package.json`, the merge gate or `REVIEW.md`; a human merges those.
