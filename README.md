# claude-agents

Version-controlled slice of `~/.claude`, the global configuration that Claude Code reads for every
project on this machine. It holds the global instructions, the subagent definitions, the skills,
the hooks, and the settings file. Nothing else in `~/.claude` is tracked.

## Why deny by default

`~/.claude` also holds conversation history, session tokens, and caches. A plain `git add` would
sweep those in, so `.gitignore` ignores everything (`/*`) and allows only named paths. A new
top-level file or directory stays untracked until it is added to the allow-list, in the same PR.

## What is tracked

| Path | What it is |
|---|---|
| `CLAUDE.md` | Global instructions. Applied to every project. |
| `settings.json` | Claude Code settings and the hook wiring. See [settings.json](#settingsjson). |
| `agents/` | Subagent definitions (`*.md`), plus `HANDOFF.md` and `TOKEN-REVIEW.md`. |
| `skills/` | Skills (`skills/<name>/SKILL.md`): `backfill`, `build`, `lib-research`. |
| `hooks/` | `PreToolUse` hooks referenced from `settings.json`, with their tests (`node --test hooks/*.test.mjs`). |
| `.github/` | Shared PR checks, CODEOWNERS, PR template, SECURITY.md and Dependabot config. |
| `.gitignore` | The allow-list itself. |

Not tracked: everything else, including `skills/synced/`. That directory holds Anthropic's built-in
skills, which are synced automatically. They are not authored here, and tracking them would add
churn on every sync.

## Agent roster

Each agent file has YAML frontmatter: `name`, `description` (the trigger text Claude Code uses to
pick the agent), `model`, `effort` (optional), `maxTurns`, and `tools`. "Writes" means `Edit` or `Write` is in the tools.

Models are full ids. `claude-opus-5-5`: `planner`, `architect`, `debugger`, `code-reviewer`.
`claude-sonnet-5-5`: `coder`, `tester`, `eval-engineer`, `silent-failure-hunter`, `researcher`,
`designer`, `refactor-cleaner`. `claude-haiku-5-5`: `docs-writer`, `release-engineer`,
`comment-analyzer`. Effort is `medium` for all but `comment-analyzer` (`low`); no agent runs at
`high` or above.

| Agent | Use it when | Tools | Writes |
|---|---|---|---|
| `architect` | Work crosses a service boundary or changes a contract or schema. Rules on structure only. | Read, Grep, Glob, Bash | No |
| `builder` | One piece of a ticket in the Vyuha flow: reproduce, smallest fix, a test that fails without it. Reports as JSON, never commits. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `checker` | Independent check of one whole ticket with its own probes in `probe/`, from the ticket text and the code before and after only. | Read, Grep, Glob, Bash, Edit, Write | `probe/` only |
| `code-reviewer` | Fresh-eyes review of a diff before a PR. Flags issues, suggests fixes, runs a deep security pass on risky diffs. | Read, Grep, Glob, Bash, Skill, ReportFindings | No |
| `coder` | Implementing a unit that is already planned, with its gate tests. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `comment-analyzer` | Auditing comments for rot and restated code. | Read, Grep, Glob, ReportFindings | No |
| `debugger` | Finding the root cause of a bug whose cause is unknown. Never patches. | Read, Grep, Glob, Bash | No |
| `designer` | UI, UX, layouts, dashboards, charts. | Read, Grep, Glob, Bash, Edit, Write, Skill, Artifact | Yes |
| `docs-writer` | Writing or updating docs from existing work. Does not decide behavior. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `eval-engineer` | Anything latent: prompts, agent behavior, judgment calls. Builds evals and a pass threshold. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `intake-planner` | Proposing a bounded work-package scope as fenced JSON from an untrusted issue description (`npm run issue` in Vyuha). | Read, Grep, Glob, Bash | No |
| `planner` | Splitting a request into buildable units and defining the measurable outcome. | Read, Grep, Glob, Bash, Write | Brief only |
| `refactor-cleaner` | Removing dead code and unused exports, using the repo's own tooling. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `release-engineer` | Committing, branching, pushing, and opening a PR for work already reviewed. | Read, Grep, Glob, Bash | Git and PR only |
| `researcher` | Choosing a library or tool, or build-vs-buy. Recommends, never installs. | Read, Grep, Glob, Bash, WebSearch, WebFetch, Skill | No |
| `silent-failure-hunter` | Swallowed errors and bad fallbacks. | Read, Grep, Glob, Bash, ReportFindings | No |
| `tester` | Test gaps, flaky gate tests, slow tests. | Read, Grep, Glob, Bash, Edit, Write | Yes |

`ReportFindings`, `Artifact`, and `Skill` are tool names listed in the frontmatter. `HANDOFF.md`
(rule 11) says an agent that cannot find a named tool or skill reports that gap in its final
report instead of searching for it.

### HANDOFF.md

The shared-state contract for agents. Each task gets `../.agents/<repo-name>/<task-slug>/brief.md`
outside the repo being worked on. Agents read the brief first, append only their own section, and write only inside the
`services:` paths in its header. The file also sets the final status words (`DONE`,
`DONE_WITH_CONCERNS`, `BLOCKED`, `NEEDS_CONTEXT`) and bars paid, deploy, or shared-state actions
unless the brief authorizes them.

### TOKEN-REVIEW.md

A review of subagent token use, reviewed 2026-09-21 per its own text. Its header says 11 of 12 items
were closed on 2026-09-22. Item 9, whether `planner` and `architect` need the Opus model, is still
open. The file says the data is missing because the capture tool was never installed. It gives
2026-09-28 as the revisit date.

## How the agents fit together

The `/build` skill (`skills/build/SKILL.md`) runs the fleet in order from the main session and stops
at two human gates.

```mermaid
flowchart TD
  P["planner writes brief.md (always)"] --> A["architect (boundary or contract change)"]
  P --> R["researcher (new dependency)"]
  P --> G1{"Gate 1: human approves plan"}
  A --> G1
  R --> G1
  G1 -->|"user-facing UI"| D["designer"]
  G1 --> C["coder"]
  D --> C
  C --> E["eval-engineer (skipped if fully deterministic)"]
  E --> DW["docs-writer"]
  DW --> T["tester (runs last)"]
  T --> CR["code-reviewer (always; deep security pass on auth, secrets, IAM or deploy config, new dependency, new network route)"]
  CR --> G2{"Gate 2: human approves push"}
  G2 --> RE["release-engineer: commit, push, PR"]
```

`planner` always runs first. `architect` and `researcher` run in parallel only when their trigger
applies. The designer is skipped when there is no UI. `code-reviewer` runs
after `tester`, so it sees the docs too. Nothing is pushed until Gate 2 passes.
Review findings go back to `coder`, for at most two fix rounds.

## Skills

- `skills/build/SKILL.md` (`build`): runs the agent fleet for a feature, fix, or refactor, with the
  two gates above. Invoked with `/build`. Not for a single trivial edit.
- `skills/backfill/SKILL.md` (`backfill`): protocol for long-running background jobs and bulk data
  changes. Requires a snapshot before the job runs, monitoring, and a completion report. Read-only
  jobs get the monitoring part only.
- `skills/lib-research/SKILL.md` (`lib-research`): procedure for choosing a library or tool before
  writing a new utility, or when comparing third-party options. Prefers an existing standard
  library or established tool over custom code.

## Hooks and guardrails

Two `PreToolUse` hooks on the `Bash` tool. Each exits 2 (blocked) with a message, 0 to allow.
Unreadable hook input or an error while checking also exits 2. Only the main-push hook has a shell
wrapper, so only it also blocks when `node` is missing or the script fails to load;
`require-merge-gate.mjs` is run by `node` directly, and a load failure there exits 1 (not blocking).

Both read only real commands. The command text is split into simple commands, respecting quotes,
`\` escapes and line continuations, `#` comments and `$((...))`; `$(...)` and backticks are checked,
inside double quotes too; shell keywords (`if`, `then`, `do`, `{`, `!`) and prefix commands (`env`,
`timeout`, `nice`, `nohup`, `sudo`, `exec`, `time`, `VAR=x`) are skipped; `sh/bash/zsh -c '...'` and
`eval ...` are checked as their inner command. A heredoc body is skipped as data, unless a shell may
read it (`bash <<EOF`, `ssh host <<EOF`, `cat <<EOF | bash`), and then it is checked as commands, as
is a here-string to a shell (`bash <<< '...'`). They cover only Claude Code Bash calls: a command typed
in a plain terminal, or a script that runs git or gh itself, is not checked. Tests:
`node --test hooks/*.test.mjs`.

Known gaps (contrived; the hooks stop mistakes, not a determined bypass): `env -S '...'`, combined
`sudo -iu`, `bash -c "$(cat)" <<EOF`, `xargs`, and commands built from variables (`$cmd`).

**`hooks/block-direct-main-push.sh`** (logic in `block-direct-main-push.mjs`) blocks any `git push`
that would update `main` or `master`, in any repo:

- an explicit destination in any spelling: `main`, `+main`, `HEAD:main`, `@:main`,
  `x:refs/heads/main`, `x:heads/main`, `:main`, `--delete main`, with `git -C dir` or `/usr/bin/git`;
- `HEAD`, `@`, or no refspec, while the current branch is `main`, or its push target (`@{push}`) is;
- every-branch pushes: `--all`, `--mirror`, `--branches`, `:`, and wildcard refspecs.

Not covered: a bare push from another branch that `push.default=matching` or a `remote.<name>.push`
refspec maps onto main.

**`hooks/require-merge-gate.mjs`** applies to the repos in its `GATED_REPOS`
(`content-sentinel-agent`, and the `agent-platform` monorepo, whose gate is
`agents/sentinel/scripts/merge-gate.mjs`). In those repos it:

- blocks every raw merge (`gh pr merge`, `gh api .../pulls/N/merge`) and names the gate command;
- blocks adding the `large-pr` label, which only a human applies;
- blocks a gate run with `--merge` when the local gate differs from `origin/dev`, or when the PR edits
  gate tooling in any folder: `scripts/merge-gate*.mjs`, `scripts/pre-push*.mjs`, `.github/`,
  `.githooks/`, any `package.json` or `REVIEW.md`. A human merges those.

Wiring in `settings.json` under `hooks.PreToolUse`:

```json
{
  "matcher": "Bash",
  "hooks": [
    { "type": "command", "command": "bash \"$HOME/.claude/hooks/block-direct-main-push.sh\"" },
    { "type": "command", "command": "node \"$HOME/.claude/hooks/require-merge-gate.mjs\"" }
  ]
}
```

## settings.json

Top-level keys only. Values are not copied here.

- `model`, `effortLevel`, `modelSettings`: model and effort settings. `autoMode`: auto-mode settings.
- `hooks`: hook wiring (see above). `enabledPlugins`: plugins switched on.
- `extraKnownMarketplaces`: extra plugin marketplaces. `theme`: UI theme.
- `agentPushNotifEnabled`: push notification toggle.

## Working on this repo

- Branch and PR. Do not push to `main`. The hook above blocks such pushes when Claude Code runs them
  through Bash. It does not stop a push typed in a plain terminal, so the rule still applies to you.
- New agent: add `agents/<name>.md` with frontmatter. `agents/` is allow-listed as a directory, so
  the file is tracked without a `.gitignore` change.
- New skill: add `skills/<name>/SKILL.md`. `skills/` is allow-listed the same way.
- New top-level file or directory: add a `!/<path>` line to `.gitignore` in the same PR, or it stays
  untracked.
- Global `CLAUDE.md` applies to every project on this machine. A `CLAUDE.md` inside a project repo
  applies only in that repo. The global file covers: working standard, services-first architecture,
  LLM calls, latent vs deterministic work, tests and evals, tech choices, completion status,
  confusion protocol, safety, after every task, PR review, no assuming, and communication.
- No build or deploy step exists in this repo. Hook changes: run `node --test hooks/*.test.mjs`.
  Everything else: read the diff and check `git status`.
