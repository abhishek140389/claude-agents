# Subagent token review (11 of 12 items closed 2026-09-22; #9 explicitly deferred to data)

Reviewed 2026-09-21 by reading the agent files only. No usage data yet.
11 of 12 items resolved 2026-09-22 without needing usage data — either the fix was safe regardless
(4, 6, 8, 10, 12) or scoped narrowly enough to keep the real trade-off intact (5, 7) after confirming
with Abhishek. Only #9 (planner/architect model choice) actually needed data and still doesn't have
any — `agento11y` capture was never installed, so the "measure for a few days" plan from 2026-09-21
hasn't started. Revisit #9 2026-09-28, or sooner if `agento11y claude install` gets run before then.

## Questions the usage data should answer

- Which agent uses the most tokens per task, and is it input (reading) or output (writing)?
- How often the test suite runs per task, and how much of that is log output.
- Whether planner and architect need Opus, or would do as well on Sonnet (about 5x cheaper).

## Broken references — FIXED 2026-09-22

1. `commit-push-pr` is a slash command (`commit-commands` plugin), not a Skill — `release-engineer.md`
   and `CLAUDE.md` called it a skill. Fixed both to name it correctly; `release-engineer.md` now
   states plainly it has no way to invoke a slash command (no `SlashCommand` tool) and always runs
   the manual git sequence — the `/commit-push-pr` command is for the top-level session only.
2. `designer.md`'s `design` skill reference split into `frontend-design:frontend-design` (aesthetic
   direction, a real skill) and the `Artifact` tool's `action: "quickstart", intent: "design"` (the
   multi-artboard canvas case, not a skill invocation at all).
3. All 11 non-planner agents now point to `~/.claude/agents/HANDOFF.md`. The 4 with zero prior
   brief.md awareness (`code-reviewer`, `security-reviewer`, `debugger`, `researcher` — all
   read-only, no write tool) got a `## Context` section: read the brief if present for scope, fall
   back to the prompt if absent, and a note that their final report / `ReportFindings` call (not an
   append to the brief) is their only output channel. The other 7 already restated the rules inline;
   left that restatement in place (removing it risked losing role-specific nuance) and added the
   HANDOFF.md pointer alongside it as the canonical source.

## Token gaps (check against data)

4. FIXED 2026-09-22, no data needed — the waste was structural: none of the 5 agents said anything
   about capping test/build output, so each just "runs it and reads it." Evidence this session: a
   clean `npm test` run prints 260-670+ lines (one line per passing test) in either repo worked on;
   truncated with `tail` every single time to keep it out of context. Added the same discipline —
   `tail -n 30` / summary line on a clean run, full output only when something actually fails or is
   relevant to a finding — to `coder.md`, `tester.md`, `release-engineer.md`, `code-reviewer.md`.
   `debugger.md` got a narrower version: cap noise from bisection runs that reproduce as expected,
   but keep full output for the run it's actually diagnosing (that detail is the job).
5. FIXED 2026-09-22, narrow scope (your call, not the broad version): coder/tester/code-reviewer
   keep re-running independently — that's real verification, not waste, and is how this session's
   CRITICAL auth-guard bug got caught (code-reviewer didn't trust anyone's claim, it checked).
   release-engineer alone may now skip its own re-run, and only when the brief's most recent
   `tests: PASS @ <hash>` entry (HANDOFF.md rule 7, new) postdates every review-finding fix and the
   hash matches the current diff exactly — same guarantee as re-running, since the diff provably
   hasn't moved, not a trust shortcut. coder.md/tester.md now record the hash on a clean pass;
   release-engineer.md states the exact skip condition and what invalidates it.
   CORRECTED same day (full fleet audit): the original hash `(git status --porcelain; git diff HEAD)`
   did NOT change when a new untracked file's contents were edited — only its name is in
   `--porcelain`, and `git diff HEAD` skips untracked files. Verified in a scratch repo. Could have
   let release-engineer ship an edited-but-untested new test file. Replaced with
   `{ git diff HEAD --binary; git ls-files -o --exclude-standard -z | xargs -0 shasum -a 256; }`,
   verified to change on tracked and untracked edits and stay stable otherwise. Also dropped the
   timestamp clause from the skip condition: an exact hash match already proves the tree is the one
   that passed, and a timestamp judgment was the wrong thing to leave to a Haiku agent.
6. FIXED 2026-09-22: confirmed real overlap by reading both files — code-reviewer's security
   bullet already covers injection/secrets/trust-boundary/authz (items 1-4 of security-reviewer's
   5 priorities, near-verbatim). `/build`'s step 4 (`SKILL.md`) now spawns security-reviewer only
   when the diff touches auth, secrets, IAM/deploy config, or new external input, instead of always
   in parallel with code-reviewer; security-reviewer.md states its distinct territory (deploy/dep
   surface, `git log -S` history scan) explicitly. Live evidence for the fix, not just the file
   read: this session's Run Now work ran code-reviewer alone (no security-reviewer) and it still
   caught a missing IAP auth guard and a wrong OAuth token scope on its own.
7. FIXED 2026-09-22, size-aware not a hard cap (your call): both agents said "the full file" with
   no distinction by size. Files under ~500 lines still get a full read, no change — cheaper than
   being clever about it and this session's reviews depended on full context for real findings.
   Above that, both now Grep for call sites/trust-boundary crossings and Read with offset/limit
   around each match plus the diffed region, and must say in the writeup when a finding depended on
   a targeted rather than full read — so review quality on large files stays visible, not silently
   degraded.
8. FIXED 2026-09-22, no trade-off (unlike 5/7): the report format already caps the OUTPUT at 2-3
   alternatives, but nothing capped the RESEARCH that produced it — easy to over-fetch checking
   every signal for every candidate before narrowing. `lib-research/SKILL.md` now: narrow to 3-4
   candidates before fetching anything (name them from what you know + one broad search, don't
   fetch your way to the shortlist), one fetch per candidate for stars/last-commit/issues (a repo
   page carries all three), a second fetch only for a live contender's real-user-feedback check.
   `researcher.md` points at the same budget so it isn't only in the skill.
9. CHECKED 2026-09-22, no change: confirmed no `agento11y` capture data exists anywhere on this
   machine — the 2026-09-21 "measure for a few days" plan hasn't actually started collecting yet.
   Decided (not just deferred by default) to leave planner/architect on Opus rather than guess at a
   real quality trade-off with zero evidence. Revisit 2026-09-28 as planned.
10. FIXED 2026-09-22: confirmed via `claude-code-guide` that the field is real —
    `maxTurns`, requires Claude Code v2.1.246+ (this machine runs 2.1.278). On limit, the subagent
    stops with output marked partial and can be resumed. Set as a generous safety net against a
    genuine runaway loop, not a tight budget — no normal task this session would have hit these:
    40 for mechanical/short roles (`docs-writer`, `release-engineer`, `sentinel-auditor`), 60 for
    investigative/review/reasoning roles (`debugger`, `researcher`, `code-reviewer`,
    `security-reviewer`, `planner`, `architect`, `designer`, `eval-engineer`, `sentinel-code-reviewer`),
    80 for the iterative build+test+fix roles (`coder`, `tester`). All 13 agent files (11 global + 2
    wp-content-sentinal) now set it.
11. docs-writer's "justify every decision" rule adds output. Accepted trade-off, on Haiku.
12. FIXED 2026-09-22, kept both files (your call — real repo-specific capability, not duplication:
    guardedFetch/severity-vocabulary checks and the sitemap-crawl summarizer have no global
    equivalent). Pinned `model: opus` (matches the global reviewer's tier) and `model: sonnet`
    (sentinel-auditor is mechanical tool-calling, no judgment calls) respectively, instead of
    silently inheriting the session model. Also renamed `code-reviewer.md` →
    `sentinel-code-reviewer.md` (frontmatter `name:` too) since sharing the exact name with the
    global `code-reviewer` agent was its own confusion risk, separate from the missing model.
    Updated every reference to keep wiring in sync: `.claude/skills/commit-push-pr/SKILL.md` (3
    places) and `CLAUDE.md` (1). Left uncommitted in the repo's working tree alongside pre-existing
    unrelated dirty state (not touched).

## Full fleet audit — 2026-09-22 (beyond the 12 token items)

Independent code-reviewer pass over all 12 agents + HANDOFF + /build, plus fixes from this session's
own incidents. Every command below was run in a scratch repo before being written in.
- HANDOFF rules 8-11 added: repo CLAUDE.md binds; no deploy/infra/paid/push actions without brief
  authorization; stop after two failed attempts; name any unavailable tool/skill. `issue:` and
  `cross_repo:` brief fields.
- Rule 7 hash: excludes `.agents/` (the brief changed the moment the hash was written into it, so
  the skip could never fire), returns empty with no HEAD (was silently hashing an error). Defined in
  one place; release-engineer points at it.
- release-engineer: decides commit contents BEFORE testing (untracked code left unstaged = tested
  tree ≠ shipped tree → NEEDS_CONTEXT); merged-PR branch check; never merges; issue/cross-repo PR
  body; dropped unused Skill tool; attribution no longer hardcoded.
- /build: worktree units commit locally and get `git merge --squash`ed back before review (they were
  never merged back, so release-engineer would ship without them); tester last and never beside
  another writer; docs before review so docs get reviewed; architect ruling reconciled into the brief
  header; maxTurns partial → resume once; removed model-override self-contradiction.
- code-reviewer (now the only security pass on most diffs): fail-closed auth, CSRF, credential type,
  contract/consumer impact across sibling repos, default-branch detection with fallback,
  ReportFindings fallback, status line. security-reviewer: same classes + credentials + CVEs.
- debugger: `git bisect --dry-run` doesn't exist; replaced with read-only history commands; prod
  incidents read-only. tester: `git stash` revert replaced with Edit-based revert; confirm new tests
  actually run (explicit test lists). coder: contract-consumer check, fail-closed auth test, stop
  and route to debugger. eval-engineer: cost budget + authorization, k-run stability. docs-writer:
  never runs deploy/infra commands it documents; no status notes in CLAUDE.md. planner: GitHub issue
  search, cross-repo flag, manual-verification list. architect: vendored-contract deploy order.
  researcher: advisories + transitive deps. lib-research: frontmatter was invalid strict YAML.

## Already fine

Read-only agents have no write tools. Haiku for mechanical roles. Reuse rule in coder, tester,
eval-engineer. Reviewers report once via `ReportFindings`.
