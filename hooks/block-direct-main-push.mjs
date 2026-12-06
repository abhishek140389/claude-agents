#!/usr/bin/env node
// PreToolUse hook (Bash): blocks any `git push` that would update main or
// master in any repo. Called by block-direct-main-push.sh (the path wired in
// settings.json). Standing rule: branch, open a PR, review first.
//
// Only real `git push` invocations are read, split out of compound commands
// with the same quote-aware splitter as require-merge-gate.mjs, so a commit
// message that mentions "main" never matches (the 2026-10-06 false positive).
//
// Blocked: an explicit main/master destination in any spelling (`main`,
// `+main`, `HEAD:main`, `x:refs/heads/main`, `:main` delete, `--delete main`),
// `HEAD` or no refspec while on main or while the branch's push target is
// main, and `--all` / `--mirror` / `--branches` / a bare `:` (they push every
// branch). Force flags don't change the answer; they're just options.
// It stops mistakes, not a determined bypass (a script that runs git is
// invisible here).
// Tests: block-direct-main-push.test.mjs
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { segments, shellInner, unwrap } from "./require-merge-gate.mjs";

const PROTECTED = new Set(["main", "master"]);
// git global options that take a separate value.
const GIT_VALUE_OPTS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
// `git push` options that take a separate value.
const PUSH_VALUE_OPTS = new Set(["--repo", "--receive-pack", "--exec", "-o", "--push-option"]);
const ALL_BRANCHES = new Set(["--all", "--mirror", "--branches"]);

// The remote resolves a short dst by DWIM: `heads/main` is refs/heads/main.
const branchName = (ref) => ref.replace(/^(refs\/)?heads\//, "");
const isHead = (ref) => ref === "HEAD" || ref === "@";

function resolveDir(base, dir) {
  if (dir === "~" || dir.startsWith("~/")) dir = path.join(os.homedir(), dir.slice(1));
  return path.resolve(base, dir);
}

// { dir, args } for `git [global opts] push <args>`, else null.
export function gitPush(seg, cwd) {
  if (path.basename(seg[0] ?? "") !== "git") return null;
  let dir = cwd;
  let i = 1;
  while (i < seg.length && seg[i].startsWith("-")) {
    if (seg[i] === "-C" && seg[i + 1]) dir = resolveDir(dir, seg[i + 1]);
    i += GIT_VALUE_OPTS.has(seg[i]) ? 2 : 1;
  }
  return seg[i] === "push" ? { dir, args: seg.slice(i + 1) } : null;
}

// Why this push is blocked, or null. deps.currentBranch(dir) and
// deps.pushTarget(dir) return a branch name or null when unknown.
export function pushVerdict(args, dir, deps) {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (ALL_BRANCHES.has(a)) return `${a} pushes every branch, main included`;
    if (PUSH_VALUE_OPTS.has(a)) i++;
    else if (a === "-d" || a === "--delete") continue;
    else if (!a.startsWith("-")) positional.push(a);
  }
  const refspecs = positional.slice(1);
  const onProtected = () => {
    const cur = deps.currentBranch(dir);
    if (cur && PROTECTED.has(cur)) return `the current branch is ${cur}`;
    const target = deps.pushTarget(dir);
    if (target && PROTECTED.has(target)) return `this branch pushes to ${target}`;
    return null;
  };
  if (refspecs.length === 0) return onProtected();
  for (const raw of refspecs) {
    // A redirect glued on (`main>/dev/null`) is not part of the refspec.
    const spec = raw.replace(/^\+/, "").replace(/\d*[<>].*$/, "");
    if (spec === ":") return "`:` pushes every matching branch, main included";
    const colon = spec.indexOf(":");
    const dst = colon === -1 ? spec : spec.slice(colon + 1);
    if (dst.includes("*")) return `the wildcard refspec ${raw} can update main`;
    if (isHead(dst)) {
      const why = onProtected();
      if (why) return why;
      continue;
    }
    if (PROTECTED.has(branchName(dst))) return `it updates ${branchName(dst)}`;
  }
  return null;
}

export function decide(command, cwd, deps) {
  let dir = cwd;
  for (const raw of segments(command)) {
    const seg = unwrap(raw);
    if (seg[0] === "cd" && seg[1]) {
      dir = resolveDir(dir, seg[1]);
      continue;
    }
    const shell = shellInner(seg);
    if (shell) {
      const inner = decide(shell, dir, deps);
      if (inner) return inner;
      continue;
    }
    const push = gitPush(seg, dir);
    if (!push) continue;
    const why = pushVerdict(push.args, push.dir, deps);
    if (why)
      return `Blocked: direct push to main/master (${why}). Branch, open a PR, and get a fresh-context review first.`;
  }
  return null;
}

function git(dir, args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

const realDeps = {
  currentBranch: (dir) => git(dir, ["symbolic-ref", "--short", "-q", "HEAD"]),
  // "origin/main" -> "main"; null when the branch has no push target.
  pushTarget: (dir) => git(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"])?.replace(/^[^/]+\//, "") ?? null,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Fails closed: if the push can't be checked, it is blocked.
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const command = input?.tool_input?.command ?? "";
    if (!/\bpush\b/.test(command)) process.exit(0);
    const msg = decide(command, input?.cwd || process.cwd(), realDeps);
    if (msg) {
      console.error(msg);
      process.exit(2);
    }
  } catch (err) {
    console.error(`Blocked: the main-push check failed (${err.message}); fix the hook, don't work around it.`);
    process.exit(2);
  }
}
