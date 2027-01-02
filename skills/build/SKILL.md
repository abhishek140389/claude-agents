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
| `planner` | Decomposition, measurable outcome, blast radius. First on a BIG unit; skipped on a SMALL one. |
| `architect` | Only for a real boundary, contract or new-module change. |
| `researcher` | Any new dependency, or build-vs-buy. |
| `designer` | User-facing surfaces, charts, layouts. |
| `coder` | Implementation + gate tests. |
| `tester` | Test gaps, flakes, assertions that are too weak. |
| `eval-engineer` | Anything latent: prompts, agent behavior, judgment. |
| `debugger` | Unexplained failures. Read-only, never patches. |
| `code-reviewer` | Fresh-context correctness and security review of the diff. Always runs; adds its deep security pass (deploy/dependency surface, IAM, secret-history scan) when the diff touches auth, secrets, IAM/deploy config, a new dependency, a network-facing route or security headers. |
| `docs-writer` | READMEs, contract docs, restart instructions. |
| `release-engineer` | Commit, push, PR. Only after Gate 2. |

Each carries its own full model id, `effort` and `maxTurns` in its frontmatter (effort is `medium`,
`low` for `comment-analyzer`; never `high` or above). Don't override the model with the
`model` parameter; the one exception is the `BLOCKED`-twice escalation in Routing rules below.

## Pipeline

**0. Triage.** You do this in one pass, reading the request and, if named, the GitHub issue. No
agent is spawned for it. Decide one of:
- **PROCEED SMALL:** one service folder, the cause or the exact change is known, no contract or
  schema change, no stored-data change, no new dependency, no design choice, no infra or deploy
  file. Skip `planner` and `architect`. Do not write the brief during triage: after Gate 1 is
  confirmed, you write a minimal brief yourself (coordination, not code) at
  `.agents/<task-slug>/brief.md`, in the location HANDOFF.md sets (in agent-platform:
  `~/Documents/codebase/agentic/.agents/agent-platform/<task-slug>/`), in the HANDOFF.md format.
  It holds only: the header lines (`status`, `issue`, `branch`, `base`, `services:` list,
  `contract_change: none`, `cross_repo: none`), the one-sentence outcome, the acceptance criteria
  copied from the issue, and the expected files. Agents then read it as on any unit, and the
  `services:` radius and "brief.md is the shared context" keep working. If the unit later
  re-triages to BIG, `planner` extends this brief and does not replace it.
- **PROCEED BIG:** anything with a contract or schema, stored data, infra, more than one service,
  a design choice, a new dependency, or a cause not yet known (a bug goes to `debugger` first, as
  in Routing rules). Full path: `planner` first, `architect` only for a real boundary, contract
  or new-module change (a change that stays inside one service folder is not one), `researcher`
  for a dependency.
- **CUT:** the request is bigger than one PR-sized slice. Accept the smallest slice that is useful
  on its own, name what was left out, and put both at Gate 1. Left-out parts become issue
  proposals, never silently dropped. Then treat the slice as SMALL or BIG.
- **ASK:** too vague to size. Ask one question at Gate 1.
- Unsure between SMALL and BIG: choose BIG and say why in one line, or ask once at Gate 1.

Record the verdict in one line at Gate 1 so the human can overrule it ("Triage: SMALL because ...").

**1. Plan.** On a BIG unit, spawn `planner`. In parallel, spawn `architect` only for a real
boundary, contract or new-module change (a change that stays inside one service folder is not
one); and `researcher` if it needs a dependency that is not already installed. The brief doesn't exist yet while they run, so give `architect` and `researcher`
the request text and the relevant paths in their prompt. `planner` writes
`.agents/<task-slug>/brief.md` per `~/.claude/agents/HANDOFF.md`. When all return, **reconcile**:
append `architect`'s and `researcher`'s sections, and if `architect`'s blast radius or
`contract_change` differs from the brief header, update the header's `services:` /
`contract_change:` / `cross_repo:` lines to the architect's ruling (architect owns structure) and
say so at Gate 1.

**2. GATE 1 — human.** On a SMALL unit this is one `AskUserQuestion` line: the triage verdict, the
one-sentence outcome and the files expected. Once it is confirmed, write the minimal brief from
step 0. Everything after it stays: `coder` with gate tests,
`eval-engineer` for latent parts, `docs-writer`, `tester` last, the pre-review gate,
`code-reviewer`, Gate 2, ship. On a BIG unit, present: the triage verdict, the measurable outcome, the units in dependency order, the blast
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

**4. Review.** Three checks run before any reviewer is spawned.

*Pre-review gate.* Run the CI-equivalent for every touched service yourself (or via `tester`). In
agent-platform that is the "Before you push" table in the root `CLAUDE.md`, one row per touched
service (`scripts/pre-push.mjs` runs the same rows but reads committed pushes, so at this stage run
the table commands). Elsewhere, the repo's own CI steps from `.github/workflows/` and `package.json`.
Do not spawn a reviewer while it is red: send the failure to `coder` (or `debugger` if the cause is
unclear), then `tester` last, and re-run the gate. Reviewer time is not spent on a tree CI rejects.

*Judge-the-judge check.* List the files in the diff that are among the checks the change is judged
by: merge gate, CI workflows, `REVIEW.md`, git hooks, test config, lint config. Name each one in the
review brief and in the Gate 2 summary. In agent-platform these already need a human merge; say so.

*Risk routing.* Classify the diff, then spawn per the table. Take the highest row that applies.

| Risk | When | Spawn |
|---|---|---|
| Low | docs, comments, or tests only; one service; no contract; no deploy files | `code-reviewer` |
| Medium | anything else that is not High | `code-reviewer` + `tester` gap check |
| High | contracts, auth, secrets, user input, infra, Dockerfile, `.github`, `package.json`, data stores, model behavior | `code-reviewer` + `tester` gap check; deep security pass only if the diff matches the security triggers below; model behavior also gets the eval evidence check |

`code-reviewer` runs its deep security pass on any diff matching the security triggers (listed below), whatever the risk row, so it is not narrowed by the table. `eval-engineer` runs once, in step 3, for latent units; at review time `code-reviewer` checks that eval evidence and does not re-run it.

`code-reviewer` always runs — its security pass (fail-closed auth, CSRF, credential type, injection,
secrets) covers the common case, and it reviews the docs diff alongside the code. The security
triggers are: the diff touches auth, secrets/credentials, IAM or deploy/infra config, a new
dependency, new external input, a new or changed network-facing route/handler, or security
headers. On a match it also runs its deep security pass (deploy and dependency surface,
`git log -S` secret-history scan, the `security-review` skill). All scoped to
the blast radius. Route findings back to `coder` (then `docs-writer` if the fix changes
documented behavior, then `tester` last). **Maximum 2 fix rounds** — if findings survive a second
round, stop and escalate to the human rather than looping.

**5. GATE 2 — human.** Present: the diff summary, surviving review findings and their disposition,
test and eval results (with eval cost), the judge-the-judge files, what needs restarting, cross-repo
merge/deploy order, and the manual checks nobody could automate (UI click-through, live run, infra
step the human must run). Confirm before anything is pushed.

*ESCALATE list.* If the diff involves any of: auth, money or billing, CI or deploy config, schema or
stored-data changes, dependencies, anything touching production, contract changes, then the first
line of Gate 2 is `ESCALATE: <which items>`. When it is present, never suggest merging unless the
human has read the diff; say the diff needs reading and do not offer a "safe to merge" verdict.

**6. Ship.** Spawn `release-engineer`. Tell it the issue number and, for cross-repo work, which PR
must merge first. It opens PRs; it never merges.

## Routing rules

- A bug report goes to `debugger` **first**, never straight to `coder`. Its root cause becomes
  `coder`'s input.
- A SMALL unit that needs a contract, stored data, a new dependency or a second service (`coder`
  returns `BLOCKED` or reports it is out of radius) is re-triaged as BIG: `planner` runs and
  extends the existing minimal brief (never replaces it), then `architect` or `researcher` as the
  Pipeline says.
- Any step returning `BLOCKED` with a failure routes to `debugger` out of band.
- A new dependency requires `researcher` before `coder` touches a manifest.
- Anything touching `contracts/` or `schemas/` requires `architect` sign-off before `coder` starts.
- After any mid-run `architect` ruling (e.g. a `coder` `BLOCKED` on the blast radius), update the
  brief header's `services:` / `contract_change:` to match the ruling **before** re-spawning the
  blocked agent — otherwise it's held to the old radius and blocks again.
- A `coder` or `tester` unit that returns `BLOCKED` twice re-runs **that unit only** with
  `model: claude-opus-5-5`, effort still `medium` (if the `Agent` tool accepts only aliases, pass
  `opus` and record the model that ran). Record the escalation in `brief.md`. Never escalate the
  whole pipeline.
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
