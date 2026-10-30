#!/usr/bin/env node
// PreToolUse hook (Bash). In a repo that has scripts/merge-gate.mjs:
//   1. blocks a raw merge (`gh [flags] pr merge`, `gh api .../pulls/N/merge`)
//      so the agent can only merge through the gate;
//   3. blocks adding the `large-pr` label (gh pr/issue edit|create, gh api):
//      that label is how a PR over the size limit gets past the gate, so a
//      human applies it. Only a human approves an oversize PR.
//   2. blocks running the gate with --merge on a PR that edits the gate
//      itself (gate script, CI, git hooks, package.json, REVIEW.md). The PR's
//      own copy of the gate is what runs, so such a PR could loosen its own
//      check. This hook lives outside the repo, so the PR can't change it;
//      a human merges those PRs.
// The free GitHub plan can't enforce branch protection on private repos;
// this is the substitute. It stops mistakes, not a determined bypass (a
// script that shells out to gh is invisible here).
// A repo is gated when its origin is in GATED_REPOS (so old branches and
// worktrees without the script are still covered) or the checkout has
// scripts/merge-gate.mjs. Other repos are unaffected.
// Tests: require-merge-gate.test.mjs
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

export const GATED_REPOS = ["abhishek140389/content-sentinel-agent"];

export const GATE_TOOLING = [
  /^scripts\/merge-gate(\.test)?\.mjs$/,
  /^\.github\//,
  /^\.githooks\//,
  /^package\.json$/,
  /^REVIEW\.md$/,
];

// Split a shell command into simple commands. Rough on purpose: quotes are
// respected, so text inside a commit message is never mistaken for a command.
export function segments(command) {
  const out = [];
  let cur = [];
  let tok = "";
  let quote = null;
  const pushTok = () => {
    if (tok) cur.push(tok);
    tok = "";
  };
  const pushSeg = () => {
    pushTok();
    if (cur.length) out.push(cur);
    cur = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else tok += ch;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "\\" && i + 1 < command.length) tok += command[++i];
    else if (/\s/.test(ch) && ch !== "\n") pushTok();
    else if (ch === "\n" || ch === ";" || ch === "|" || ch === "&" || ch === "`" || ch === "(" || ch === ")") pushSeg();
    else if (ch === "$" && command[i + 1] === "(") {
      pushSeg();
      i++;
    } else tok += ch;
  }
  pushSeg();
  return out;
}

const GH_FLAGS_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);

// Drop `FOO=bar`, `env`, `command` prefixes.
function unwrap(seg) {
  let i = 0;
  while (i < seg.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i]) || seg[i] === "env" || seg[i] === "command")) i++;
  return seg.slice(i);
}

// { args, repo } for a gh call: args without global flags, repo from
// -R/--repo/GH_REPO or a `repos/<owner>/<name>/` API path. null if not gh.
function ghCall(seg) {
  const env = seg.find((t) => t.startsWith("GH_REPO="));
  const s = unwrap(seg);
  if (s[0] !== "gh" && !s[0]?.endsWith("/gh")) return null;
  let repo = env ? env.slice("GH_REPO=".length) : null;
  const args = [];
  for (let j = 1; j < s.length; j++) {
    if (s[j] === "-R" || s[j] === "--repo") repo = s[++j];
    else if (s[j].startsWith("--repo=")) repo = s[j].slice("--repo=".length);
    else if (GH_FLAGS_WITH_VALUE.has(s[j])) j++;
    else if (s[j].startsWith("--hostname=")) continue;
    else args.push(s[j]);
  }
  const api = args.find((t) => /(^|\/)repos\/[^/]+\/[^/]+\//.test(t));
  if (!repo && api) repo = api.match(/repos\/([^/]+\/[^/]+)\//)[1];
  return { args, repo };
}

export const SIZE_LABEL = "large-pr";

// True for `gh pr|issue edit|create` that adds SIZE_LABEL (--add-label, --label,
// -l, comma lists, --flag=value) and for `gh api` calls that mention both
// the label and a labels endpoint.
export function addsSizeLabel(seg) {
  const c = ghCall(seg);
  if (!c) return false;
  const a = c.args;
  const has = (list) => list.split(",").some((x) => x.trim().toLowerCase() === SIZE_LABEL);
  if ((a[0] === "pr" || a[0] === "issue") && (a[1] === "edit" || a[1] === "create")) {
    for (let i = 2; i < a.length; i++) {
      if (["--add-label", "--label", "-l"].includes(a[i])) {
        if (a[i + 1] && has(a[i + 1])) return true;
      } else {
        const m = a[i].match(/^(?:--add-label|--label)=(.*)$/);
        if (m && has(m[1])) return true;
      }
    }
  }
  if (a[0] === "api")
    return a.some((t) => t.toLowerCase().includes(SIZE_LABEL)) && a.some((t) => /labels/i.test(t));
  return false;
}

export function isRawMerge(seg) {
  const c = ghCall(seg);
  if (!c) return false;
  const a = c.args;
  if (a[0] === "pr" && a[1] === "merge") return true;
  return a[0] === "api" && a.some((t) => /(^|\/)pulls\/\d+\/merge$/.test(t));
}

const repoName = (r) => (r ?? "").replace(/^(https?:\/\/)?github\.com\//, "").replace(/\.git$/, "");

// `npm run merge -- N --merge` or `node [path/]merge-gate.mjs N --merge`.
// Returns the PR number, or null when this isn't a merging gate run.
export function gateMergePr(seg) {
  const isNpm = seg[0] === "npm" && seg[1] === "run" && seg[2] === "merge";
  const isNode = seg[0] === "node" && seg.some((t) => t.endsWith("merge-gate.mjs"));
  if ((!isNpm && !isNode) || !seg.includes("--merge")) return null;
  return seg.find((t) => /^\d+$/.test(t)) ?? null;
}

function resolveDir(base, dir) {
  if (dir === "~" || dir.startsWith("~/")) dir = path.join(os.homedir(), dir.slice(1));
  return path.resolve(base, dir);
}

// Pure decision. deps:
//   isGated(dir) -> bool
//   changedFiles(dir, pr) -> string[]      (throws on error)
//   gateMatchesMain(dir) -> bool           (throws on error)
// Returns null to allow, or the block message.
export function decide(command, cwd, deps) {
  let dir = cwd;
  for (const raw of segments(command)) {
    const seg = unwrap(raw);
    if (seg[0] === "cd" && seg[1]) {
      dir = resolveDir(dir, seg[1]);
      continue;
    }
    // bash -c "<cmd>": check the inner command from the same directory.
    if (/^(ba|z)?sh$/.test(seg[0] ?? "") && seg[1] === "-c" && seg[2]) {
      const inner = decide(seg[2], dir, deps);
      if (inner) return inner;
      continue;
    }
    const gh = ghCall(raw);
    const targetGated = gh?.repo ? GATED_REPOS.includes(repoName(gh.repo)) : false;
    if (!targetGated && !deps.isGated(dir)) continue;
    if (addsSizeLabel(raw))
      return `Blocked: the "${SIZE_LABEL}" label approves a PR over the size limit, so a human applies it (GitHub UI or your own terminal).`;
    if (isRawMerge(raw))
      return "Blocked: this repo merges through its gate. Run: npm run merge -- <pr> --merge (see REVIEW.md).";
    const pr = gateMergePr(seg);
    if (pr) {
      let same;
      try {
        same = deps.gateMatchesMain(dir);
      } catch (err) {
        return `Blocked: couldn't compare the local gate with origin/main (${err.message}).`;
      }
      if (!same)
        return "Blocked: the local merge gate differs from origin/main (uncommitted, staged or branch changes). Run it from a clean main-equivalent gate, or a human merges.";
      let files;
      try {
        files = deps.changedFiles(dir, pr);
      } catch (err) {
        return `Blocked: couldn't list PR #${pr}'s files to check for gate changes (${err.message}).`;
      }
      const hit = files.filter((f) => GATE_TOOLING.some((re) => re.test(f)));
      if (hit.length)
        return `Blocked: PR #${pr} edits the merge gate or CI (${hit.join(", ")}). A human reviews and merges this one.`;
    }
  }
  return null;
}

function gitTop(dir) {
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

const realDeps = {
  isGated(dir) {
    const top = existsSync(dir) ? gitTop(dir) : null;
    if (!top) return false;
    if (existsSync(path.join(top, "scripts", "merge-gate.mjs"))) return true;
    const r = spawnSync("git", ["-C", top, "remote", "get-url", "origin"], { encoding: "utf8" });
    const m = r.status === 0 ? r.stdout.trim().match(/github\.com[:/](.+?)(\.git)?$/) : null;
    return !!m && GATED_REPOS.includes(m[1]);
  },
  gateMatchesMain(dir) {
    const top = gitTop(dir);
    // Exit 0 = same as origin/main, 1 = differs (worktree or index), else error.
    const r = spawnSync("git", ["-C", top, "diff", "--quiet", "origin/main", "--", "scripts/merge-gate.mjs"], { encoding: "utf8" });
    if (r.status === 0) return true;
    if (r.status === 1) return false;
    throw new Error(r.stderr.trim() || `git exit ${r.status}`);
  },
  changedFiles(dir, pr) {
    const r = spawnSync("gh", ["pr", "diff", pr, "--name-only"], { cwd: dir, encoding: "utf8" });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(r.stderr.trim() || `gh exit ${r.status}`);
    return r.stdout.split("\n").filter(Boolean);
  },
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0);
  }
  const command = input?.tool_input?.command ?? "";
  if (!/\bgh\b|merge/.test(command)) process.exit(0);
  const msg = decide(command, input?.cwd || process.cwd(), realDeps);
  if (msg) {
    console.error(msg);
    process.exit(2);
  }
}
