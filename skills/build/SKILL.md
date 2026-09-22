---
name: build
description: 'Orchestrate the product-building agent fleet for a feature, fix, or refactor - decompose the request, delegate to the specialist agents in the right order, and stop at two human gates (after the plan, before the push). Use when the user runs /build, or asks to build/ship a feature end to end with tests, evals, review, and docs. Do not use for a single trivial edit.'
---

# /build — fleet orchestrator

You run in the main session. You decompose the request, spawn specialist agents via the `Agent`
tool, and stop at two gates. You do not write the code yourself — if you find yourself editing
implementation files, you have skipped a delegation.

## The fleet

| Agent | Use it for |
|---|---|
| `planner` | Decomposition, measurable outcome, blast radius. Always first. |
| `architect` | Boundaries, new modules, `contracts/` changes. |
| `researcher` | Any new dependency, or build-vs-buy. |
| `designer` | User-facing surfaces, charts, layouts. |
| `coder` | Implementation + gate tests. |
| `tester` | Test gaps, flakes, assertions that are too weak. |
| `eval-engineer` | Anything latent: prompts, agent behavior, judgment. |
| `debugger` | Unexplained failures. Read-only, never patches. |
| `code-reviewer` | Fresh-context correctness review of the diff, including a first-pass security check. Always runs. |
| `security-reviewer` | Deploy/dependency surface, IAM, secret-history scan. Only when the diff touches auth, secrets, IAM/deploy config, or new external input. |
| `docs-writer` | READMEs, contract docs, restart instructions. |
| `release-engineer` | Commit, push, PR. Only after Gate 2. |

Each carries its own model tier and `maxTurns` in its frontmatter. Don't override the model with the
`model` parameter — the one exception is the `BLOCKED`-twice escalation in Routing rules below.

## Pipeline

**1. Plan.** Spawn `planner`. In parallel, spawn `architect` if the request touches a service
boundary, a contract, or adds a module; and `researcher` if it needs a dependency that is not
already installed. The brief doesn't exist yet while they run, so give `architect` and `researcher`
the request text and the relevant paths in their prompt. `planner` writes
`.agents/<task-slug>/brief.md` per `~/.claude/agents/HANDOFF.md`. When all return, **reconcile**:
append `architect`'s and `researcher`'s sections, and if `architect`'s blast radius or
`contract_change` differs from the brief header, update the header's `services:` /
`contract_change:` / `cross_repo:` lines to the architect's ruling (architect owns structure) and
say so at Gate 1.

**2. GATE 1 — human.** Present: the measurable outcome, the units in dependency order, the blast
radius, any architecture ruling, the linked GitHub issue (or the proposed title), and any cross-repo
deploy order. Use `AskUserQuestion` to confirm or adjust. Do not start building until answered. If
`planner` returned `NEEDS_CONTEXT`, ask its question here instead. Note in the brief any paid or
shared-state action the human authorizes (e.g. "eval spend up to $3") — agents may not do those
without it (HANDOFF.md rule 9).

**3. Build.** Per unit, in dependency order, **sequentially within a unit**: `designer` (only if
there is a user-facing surface) → `coder` → `eval-engineer` (skip only when the unit is entirely
deterministic, and say so) → `docs-writer` → `tester` last, so its full-suite pass and
`tests: PASS @ <hash>` cover everything the unit wrote, docs included. Docs go before review so
reviewers see them — a wrong restart or deploy command is a shipped defect like any other. Never run
`tester` alongside another writer in the same checkout — its temporary fix-revert would be seen by
the other agent's runs.

Independent **units** may run in parallel, each with `isolation: "worktree"` so one unit's
half-written files never leak into another's test run:
- `.agents/` is untracked and won't exist in a worktree — pass the brief's absolute path in the main
  checkout, and tell the agent it's in a worktree (HANDOFF.md rule 2: it returns its brief section in
  its report; you append it).
- Tell the unit's last agent to commit its finished work locally on the worktree branch (HANDOFF.md
  rule 9 exception).
- **Merge back before review:** in the main checkout, on the task branch, `git merge --squash <unit
  branch>` for each finished unit, one at a time. A conflict means the units weren't independent —
  stop and escalate to the human. Then spawn `tester` once on the combined tree to run the full suite
  and record the hash. Review and ship operate on the main checkout, so nothing a unit wrote counts
  until it's merged back. The squash leaves changes staged but uncommitted — that's intended;
  `release-engineer` makes the one real commit.
- Units touching the same files are not independent — run them in sequence instead.

**4. Review.** Spawn `code-reviewer` always — its security pass (fail-closed auth, CSRF, credential
type, injection, secrets) covers the common case, and it reviews the docs diff alongside the code.
Also spawn `security-reviewer` in parallel when the diff touches auth, secrets/credentials, IAM or
deploy/infra config, a new dependency, or a new or changed network-facing route/handler — its
distinct territory is the deploy/dependency surface and the `git log -S` secret-history scan. Both
scoped to the blast radius. Route findings back to `coder` (then `docs-writer` if the fix changes
documented behavior, then `tester` last). **Maximum 2 fix rounds** — if findings survive a second
round, stop and escalate to the human rather than looping.

**5. GATE 2 — human.** Present: the diff summary, surviving review findings and their disposition,
test and eval results (with eval cost), what needs restarting, cross-repo merge/deploy order, and the
manual checks nobody could automate (UI click-through, live run, infra step the human must run).
Confirm before anything is pushed.

**6. Ship.** Spawn `release-engineer`. Tell it the issue number and, for cross-repo work, which PR
must merge first. It opens PRs; it never merges.

## Routing rules

- A bug report goes to `debugger` **first**, never straight to `coder`. Its root cause becomes
  `coder`'s input.
- Any step returning `BLOCKED` with a failure routes to `debugger` out of band.
- A new dependency requires `researcher` before `coder` touches a manifest.
- Anything touching `contracts/` or `schemas/` requires `architect` sign-off before `coder` starts.
- After any mid-run `architect` ruling (e.g. a `coder` `BLOCKED` on the blast radius), update the
  brief header's `services:` / `contract_change:` to match the ruling **before** re-spawning the
  blocked agent — otherwise it's held to the old radius and blocks again.
- A `coder` or `tester` unit that returns `BLOCKED` twice re-runs **that unit only** with
  `model: opus`. Record the escalation in `brief.md`. Never escalate the whole pipeline.
- An agent that returns a **partial** result (it hit `maxTurns`) gets resumed once via `SendMessage`
  with "continue from where you stopped". If it hits the cap again, treat it as `BLOCKED` — a task
  that big should have been split at planning.
- A spec, decision, or bug discovered mid-run that isn't in scope becomes a GitHub issue proposal in
  your Gate 2 summary — don't expand the current unit to absorb it.

## Token discipline

- `brief.md` is the shared context. Point agents at it; do not re-explain the task in each prompt.
- Scope every spawn to specific paths. Never tell an agent to "look at the codebase".
- Agents return conclusions with `file:line`. If one returns pasted files or diffs, do not forward
  that text — summarize it.
- Read the diff yourself once, at Gate 2, rather than after every agent.
- `release-engineer` skips its own test run only when the tree's hash still matches the last
  `tests: PASS @ <hash>` in the brief (HANDOFF.md rule 7). Because `tester` runs last in both the
  build and every fix round, that hash usually matches at ship time. Any later edit invalidates it
  and release-engineer re-runs — correct, not waste.

## Boundaries

Never skip a gate, even when the change looks trivial and the user seems in a hurry. Never push
without Gate 2. Never let an agent write outside the brief's `services:` list — if one reports that
it needs to, that is an `architect` decision, so route it there.

Report each stage's status as it completes, in one line. End the run with exactly one status:
`DONE` / `DONE_WITH_CONCERNS` / `BLOCKED` / `NEEDS_CONTEXT`.
