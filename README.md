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
| `hooks/` | Shell hook scripts referenced from `settings.json`. |
| `.gitignore` | The allow-list itself. |

Not tracked: everything else, including `skills/synced/`. That directory holds Anthropic's built-in
skills, which are synced automatically. They are not authored here, and tracking them would add
churn on every sync.

## Agent roster

Each agent file has YAML frontmatter: `name`, `description` (the trigger text Claude Code uses to
pick the agent), `model`, `effort`, `maxTurns`, and `tools`. "Writes" means `Edit` or `Write` is in the tools.

Models are full ids. `claude-opus-5-5`: `planner`, `architect`, `debugger`, `code-reviewer`.
`claude-sonnet-5-5`: `coder`, `tester`, `eval-engineer`, `silent-failure-hunter`, `researcher`,
`designer`, `refactor-cleaner`. `claude-haiku-5-5`: `docs-writer`, `release-engineer`,
`comment-analyzer`. Effort is `medium` for all but `comment-analyzer` (`low`); no agent runs at
`high` or above.

| Agent | Use it when | Tools | Writes |
|---|---|---|---|
| `architect` | Work crosses a service boundary or changes a contract or schema. Rules on structure only. | Read, Grep, Glob, Bash | No |
| `code-reviewer` | Fresh-eyes review of a diff before a PR. Flags issues, suggests fixes, runs a deep security pass on risky diffs. | Read, Grep, Glob, Bash, Skill, ReportFindings | No |
| `coder` | Implementing a unit that is already planned, with its gate tests. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `comment-analyzer` | Auditing comments for rot and restated code. | Read, Grep, Glob, ReportFindings | No |
| `debugger` | Finding the root cause of a bug whose cause is unknown. Never patches. | Read, Grep, Glob, Bash | No |
| `designer` | UI, UX, layouts, dashboards, charts. | Read, Grep, Glob, Bash, Edit, Write, Skill, Artifact | Yes |
| `docs-writer` | Writing or updating docs from existing work. Does not decide behavior. | Read, Grep, Glob, Bash, Edit, Write | Yes |
| `eval-engineer` | Anything latent: prompts, agent behavior, judgment calls. Builds evals and a pass threshold. | Read, Grep, Glob, Bash, Edit, Write | Yes |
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

The shared-state contract for agents. Each task gets `.agents/<task-slug>/brief.md` in the repo being
worked on. Agents read the brief first, append only their own section, and write only inside the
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

`hooks/block-direct-main-push.sh` is a `PreToolUse` hook on the `Bash` tool. Before a shell command
runs, the script reads the command text from the hook input. It exits with code 2 (blocked) when
the text contains `git push` (matched as `\bgit[[:space:]]+push\b`) and either:

- `main` or `master` appears as a whitespace- or colon-delimited word anywhere in the command, or
- the command is a bare `git push`, optionally followed by `origin` or `upstream`, anchored at the
  start of the command (`^git`), while the current branch is `main` or `master`.

The first rule is over-broad: `git push origin feat && echo main` is blocked even though it pushes
only `feat`. Any command whose text contains a `git push` and the word `main` is blocked, even an
unrelated one such as a `gh issue create` whose body mentions both. The check reads command text
only. These pushes to main are NOT blocked:

- `git push -u origin HEAD` while on main (no `main` word; the bare-push check does not match `HEAD`).
- `cd /repo && git push` while on main (the bare-push check is anchored with `^git`).
- `git -C /repo push origin main` (the pattern needs `push` right after `git`).
- `git push origin +main` (a force push; `+main` is not preceded by whitespace or a colon).
- `git push origin HEAD:refs/heads/main` (`refs/heads/main` is not a delimited word).

The block message tells the agent to branch, open a PR, and get a review first. Pushes to other
branches with none of the above pass. These gaps are tracked in #3 (`abhishek140389/claude-agents`).
The hook covers only Claude Code Bash calls. A push typed in a plain terminal is not checked.

The hook is wired in `settings.json` under `hooks.PreToolUse`:

```json
{
  "matcher": "Bash",
  "hooks": [
    { "type": "command", "command": "bash \"$HOME/.claude/hooks/block-direct-main-push.sh\"" }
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
- No build or deploy step exists in this repo. Verify changes by reading the diff and checking
  `git status`.
