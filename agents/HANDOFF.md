# Handoff contract

Every agent in the build fleet shares state through one file per task:
`../.agents/<repo-name>/<task-slug>/brief.md`, outside the git repo being worked on
(never create `.agents/` inside a git working tree).

## Format

```
# <task-slug>
status: planning | building | review | blocked | done
outcome: <the measurable thing + where its trace lands, e.g. "p95 ingest < 400ms, logged as ingest.latency">
services: [services/foo, contracts/bar]      # blast radius; nobody writes outside this
contract_change: none | <name>@<old>-><new>
issue: <repo>#<n> | none (proposed title: "...")
cross_repo: none | <repo> ships first: <why>

## <agent-name> — <ISO timestamp>
decisions / findings / files touched
```

## Rules — these bind every agent

1. **Read `brief.md` first.** It is the context. Do not ask the orchestrator to re-explain what is
   already written there.
2. **Append your own section. Never edit another agent's section.** If you disagree with an earlier
   section, say so in yours. If the orchestrator tells you you're running in parallel with another
   writer, or in a worktree, return your section in your final report instead of editing `brief.md`
   — the orchestrator appends it, so two agents never write the same file at once. Likewise if your
   prompt says the brief is a read-only packet (a Vyuha run): do not write `brief.md`, return your
   section in your final message.
3. **Never write outside `services:`.** If the work genuinely requires it, stop and report
   `BLOCKED` — widening the blast radius is an architecture decision and belongs to `architect`.
4. **Report conclusions, not dumps.** Cite `file.ts:42`. Never paste whole files or diffs back to
   the orchestrator; it can read them.
5. **End with exactly one status:** `DONE`, `DONE_WITH_CONCERNS` (list each with severity),
   `BLOCKED` (what blocks, what you tried), `NEEDS_CONTEXT` (exactly what is missing).
   "Partially done" is not a status.
6. If `brief.md` does not exist and you were spawned directly rather than by `/build`, work from the
   prompt you were given and say so in your report — do not create the file yourself unless you are
   `planner`.
7. **When you run the full test suite to a clean pass, record the tree it passed against**:
   `tests: PASS @ <hash>`, where `<hash>` is the output of exactly this (the one canonical copy —
   other files point here rather than repeating it):
   ```
   git rev-parse --verify -q HEAD >/dev/null && { git diff HEAD --binary -- . ':!.agents'; git ls-files -o --exclude-standard -z -- . ':!.agents' | xargs -0 shasum -a 256; } | shasum -a 256 | cut -d' ' -f1
   ```
   It covers tracked changes and new untracked files' contents, and excludes `.agents/` (the brief
   itself changes the moment you record the hash). Empty output (e.g. no commits yet) means no
   hash — don't record one. It does not cover gitignored files (`.env`, `node_modules`, build
   output). The only consumer is `release-engineer`'s precondition 2; this never licenses anyone to
   skip tests they'd otherwise run. Never fabricate a hash or claim `PASS` without running it.
8. **The repo's `CLAUDE.md` binds you.** Its conventions (branch naming, commit style, model
   pinning, docs to update alongside code) override generic defaults here. If it isn't already in
   your context, read it before starting.
9. **No shared-state or paid actions without explicit authorization in the brief.** Never run
   deploys, infra/IAM scripts, `gcloud`/`kubectl`/cloud-console mutations, database migrations,
   paid LLM evals, or anything that pushes, publishes, or messages outside the repo. Report the exact
   command for the human instead. Destructive local git (`reset --hard`, `checkout --`, `clean`,
   force push, branch deletion) is never yours to run. Only `release-engineer` commits to the task
   branch or pushes. One exception: an agent the orchestrator runs in an isolated worktree commits
   its finished work locally on that worktree's own branch (never pushes) so the orchestrator can
   merge it back.
10. **Stop instead of thrashing.** If the same failure survives two genuine attempts, report
    `BLOCKED` with the failure output and what you tried. A third blind retry costs tokens and hides
    the problem; `debugger` exists for exactly this.
11. **If a tool or skill your instructions name isn't available** (e.g. `ReportFindings`,
    `Artifact`, a named skill), don't burn turns looking for it: produce the same content in your
    final report, in the same structure, and name what was unavailable so the gap is visible.
