#!/usr/bin/env node
// PreToolUse hook (Bash). In a repo that has scripts/merge-gate.mjs:
//   1. blocks a raw merge (`gh [flags] pr merge`, `gh api .../pulls/N/merge`)
//      so the agent can only merge through the gate;
//   3. blocks adding the `large-pr` label (gh pr/issue edit|create, gh api):
//      that label is how a PR over the size limit gets past the gate, so a
//      human applies it. Only a human approves an oversize PR.
//   2. blocks running the gate with --merge on a PR that edits the gate
//      itself (gate script, CI, git hooks, any package.json or REVIEW.md). The PR's
//      own copy of the gate is what runs, so such a PR could loosen its own
//      check. This hook lives outside the repo, so the PR can't change it;
//      a human merges those PRs.
// The free GitHub plan can't enforce branch protection on private repos;
// this is the substitute. It stops mistakes, not a determined bypass (a
// script that shells out to gh is invisible here).
// A repo is gated when its origin is in GATED_REPOS (so old branches and
// worktrees without the script are still covered) or the checkout has that
// repo's gate file. Other repos are unaffected.
// Tests: require-merge-gate.test.mjs
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const DEFAULT_REPO = "abhishek140389/content-sentinel-agent";
export const GATED_REPOS = {
  [DEFAULT_REPO]: { gate: "scripts/merge-gate.mjs", run: "npm run merge -- <pr> --merge" },
  // The monorepo's gate covers every PR (each service's CI job), so every raw merge is blocked.
  "abhishek140389/agent-platform": {
    gate: "agents/sentinel/scripts/merge-gate.mjs",
    run: "cd agents/sentinel && npm run merge -- <pr> --merge",
  },
};

// Matched in any folder, not only the repo root: in the monorepo a service's
// own package.json, REVIEW.md or .githooks/ is just as able to loosen a check.
export const GATE_TOOLING = [
  /(^|\/)scripts\/merge-gate(\.test)?\.mjs$/,
  /(^|\/)scripts\/pre-push(\.test)?\.mjs$/,
  /(^|\/)\.github\//,
  /(^|\/)\.githooks\//,
  /(^|\/)package\.json$/,
  /(^|\/)REVIEW\.md$/,
];

// Split a shell command into simple commands. Rough on purpose: quotes are
// respected, so text inside a commit message is never mistaken for a command,
// but `$(...)` and backticks inside double quotes are split too (they run).
// `#` comments and `$((...))`/`((...))` arithmetic are skipped; `2>&1`/`&>`
// don't split. Heredoc bodies are data (a commit message, a file) and are
// skipped, unless a shell may read them: the owning command is a shell, ssh or
// eval, is unknown, or the line has a pipe (`cat <<EOF | bash`). Then, as for
// a here-string to a shell (`bash <<< '...'`), the text is split as commands.
// A heredoc with no terminator line is left in place (fail safe).
const BODY_RUNNERS = /^((ba|z|da|k)?sh|ssh|eval)$/;
const runsInput = (owner) =>
  owner.length === 0 || (BODY_RUNNERS.test(path.basename(owner[0])) && !shellInner(owner));

// Index of the `)` closing the `(` at `open`, or -1. Rough: ignores quotes.
function closeParen(command, open) {
  let depth = 0;
  for (let k = open; k < command.length; k++) {
    if (command[k] === "(") depth++;
    else if (command[k] === ")" && --depth === 0) return k;
  }
  return -1;
}

export function segments(command) {
  const out = [];
  let cur = [];
  let tok = "";
  let quote = null;
  let pending = []; // heredocs opened on the current line
  let linePipe = false;
  let hereString = false; // the next token is a here-string a shell runs
  const pushTok = () => {
    if (tok && hereString) {
      out.push(...segments(tok));
      hereString = false;
    } else if (tok) cur.push(tok);
    tok = "";
  };
  const pushSeg = () => {
    pushTok();
    if (cur.length) out.push(cur);
    cur = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && '"\\$`'.includes(command[i + 1] ?? "")) tok += command[++i];
      else if (ch === "$" && command[i + 1] === "(" && command[i + 2] !== "(") {
        const end = closeParen(command, i + 1);
        if (end === -1) tok += ch;
        else {
          out.push(...segments(command.slice(i + 2, end)));
          tok += command.slice(i, end + 1);
          i = end;
        }
      } else if (ch === "`") {
        const end = command.indexOf("`", i + 1);
        if (end === -1) tok += ch;
        else {
          out.push(...segments(command.slice(i + 1, end)));
          tok += command.slice(i, end + 1);
          i = end;
        }
      } else tok += ch;
    } else if (quote) {
      if (ch === quote) quote = null;
      else tok += ch;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "\\" && command[i + 1] === "\n") i++; // line continuation
    else if (ch === "\\" && i + 1 < command.length) tok += command[++i];
    else if (ch === "#" && tok === "") {
      while (i + 1 < command.length && command[i + 1] !== "\n") i++;
    } else if (command.startsWith("$((", i) || command.startsWith("((", i)) {
      const end = command.indexOf("))", i);
      if (end === -1) tok += ch;
      else {
        tok += command.slice(i, end + 2);
        i = end + 1;
      }
    } else if (command.startsWith("<<<", i)) {
      const owner = unwrap(cur.concat(tok ? [tok] : []));
      pushTok();
      hereString = owner.length > 0 && runsInput(owner);
      i += 2;
    } else if (command.startsWith("<<", i)) {
      const m = command.slice(i + 2).match(/^(-?)[ \t]*\\?(['"]?)([^\s'"<>|&;()]+)\2/);
      if (!m) {
        tok += "<<";
        i++;
        continue;
      }
      const owner = unwrap(cur.concat(tok ? [tok] : []));
      pending.push({ word: m[3], dash: m[1] === "-", runs: runsInput(owner) });
      i += 1 + m[0].length;
    } else if (/\s/.test(ch) && ch !== "\n") pushTok();
    else if (ch === "\n") {
      pushSeg();
      const pipe = linePipe;
      linePipe = false;
      if (!pending.length) continue;
      let j = i + 1;
      const bodies = [];
      for (const h of pending) {
        const start = j;
        let found = false;
        while (j < command.length) {
          let e = command.indexOf("\n", j);
          if (e === -1) e = command.length;
          const line = command.slice(j, e).replace(/\r$/, "");
          const body = command.slice(start, j);
          j = e + 1;
          if ((h.dash ? line.replace(/^\t+/, "") : line) === h.word) {
            bodies.push({ h, body });
            found = true;
            break;
          }
        }
        if (!found) break;
      }
      if (bodies.length === pending.length) {
        for (const { h, body } of bodies) if (h.runs || pipe) out.push(...segments(body));
        i = j - 1;
      }
      pending = [];
    } else if (ch === "&" && (command[i - 1] === ">" || command[i + 1] === ">")) tok += ch; // 2>&1, &>
    else if (ch === ";" || ch === "|" || ch === "&" || ch === "`" || ch === "(" || ch === ")") {
      if (ch === "|") linePipe = true;
      pushSeg();
    } else if (ch === "$" && command[i + 1] === "(") {
      pushSeg();
      i++;
    } else tok += ch;
  }
  pushSeg();
  return out;
}

// Commands that run their arguments as a command (`timeout 60 git push`), with
// the options of each that take a separate value.
const PREFIXES = {
  env: ["-u", "-C", "-S", "--unset", "--chdir", "--split-string"],
  command: [],
  exec: ["-a"],
  nohup: [],
  time: [],
  nice: ["-n"],
  caffeinate: ["-t", "-w"],
  sudo: ["-u", "-g", "-C", "-h", "-p", "-U", "-r", "-t"],
  timeout: ["-k", "-s", "--kill-after", "--signal"],
};

// Shell words that can start a segment before the real command
// (`if x; then git push ...`, `{ git push; }`, `! git push`).
const KEYWORDS = new Set(["if", "then", "else", "elif", "while", "until", "do", "!", "{", "}"]);

// Drop shell keywords, `FOO=bar` assignments and prefix commands with their options.
export function unwrap(seg) {
  let i = 0;
  while (i < seg.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i])) {
      i++;
      continue;
    }
    if (KEYWORDS.has(seg[i])) {
      i++;
      continue;
    }
    const name = path.basename(seg[i]);
    if (!Object.hasOwn(PREFIXES, name)) break;
    i++;
    while (i < seg.length && (seg[i].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i])))
      i += PREFIXES[name].includes(seg[i]) ? 2 : 1;
    if (name === "timeout") i++; // the duration
  }
  return seg.slice(i);
}

// The command string of `sh -c`, `bash -lc`, `/bin/zsh -ec`, `eval ...`, else null.
export function shellInner(seg) {
  if (seg[0] === "eval") return seg.length > 1 ? seg.slice(1).join(" ") : null;
  if (!/^(ba|z|da|k)?sh$/.test(path.basename(seg[0] ?? ""))) return null;
  const k = seg.findIndex((t, j) => j > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(t));
  return k > 0 && seg[k + 1] ? seg[k + 1] : null;
}

const GH_FLAGS_WITH_VALUE = new Set(["-R", "--repo", "--hostname"]);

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
  // `npm run merge` or `npm --prefix agents/sentinel run merge`.
  const run = seg.indexOf("run");
  const isNpm = seg[0] === "npm" && run > 0 && seg[run + 1] === "merge";
  const isNode = seg[0] === "node" && seg.some((t) => t.endsWith("merge-gate.mjs"));
  if ((!isNpm && !isNode) || !seg.includes("--merge")) return null;
  return seg.find((t) => /^\d+$/.test(t)) ?? null;
}

function resolveDir(base, dir) {
  if (dir === "~" || dir.startsWith("~/")) dir = path.join(os.homedir(), dir.slice(1));
  return path.resolve(base, dir);
}

// Pure decision. deps:
//   isGated(dir) -> repo name (or true for the default repo) / false
//   changedFiles(dir, pr) -> string[]      (throws on error)
//   gateMatchesDev(dir, gatePath) -> bool           (throws on error)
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
    const shell = shellInner(seg);
    if (shell) {
      const inner = decide(shell, dir, deps);
      if (inner) return inner;
      continue;
    }
    const gh = ghCall(raw);
    const targetGated = gh?.repo ? repoName(gh.repo) in GATED_REPOS : false;
    const local = targetGated ? null : deps.isGated(dir);
    if (!targetGated && !local) continue;
    const name = targetGated ? repoName(gh.repo) : local;
    const cfg = GATED_REPOS[name] ?? GATED_REPOS[DEFAULT_REPO];
    if (addsSizeLabel(raw))
      return `Blocked: the "${SIZE_LABEL}" label approves a PR over the size limit, so a human applies it (GitHub UI or your own terminal).`;
    if (isRawMerge(raw)) return `Blocked: this repo merges through its gate. Run: ${cfg.run} (see REVIEW.md).`;
    const pr = gateMergePr(seg);
    if (pr) {
      let same;
      try {
        same = deps.gateMatchesDev(dir, cfg.gate);
      } catch (err) {
        return `Blocked: couldn't compare the local gate with origin/dev (${err.message}).`;
      }
      if (!same)
        return "Blocked: the local merge gate differs from origin/dev (uncommitted, staged or branch changes). Run it from a clean dev-equivalent gate, or a human merges.";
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
    for (const [name, cfg] of Object.entries(GATED_REPOS)) if (existsSync(path.join(top, cfg.gate))) return name;
    const r = spawnSync("git", ["-C", top, "remote", "get-url", "origin"], { encoding: "utf8" });
    const m = r.status === 0 ? r.stdout.trim().match(/github\.com[:/](.+?)(\.git)?$/) : null;
    return m && m[1] in GATED_REPOS ? m[1] : false;
  },
  gateMatchesDev(dir, gate = "scripts/merge-gate.mjs") {
    const top = gitTop(dir);
    // Exit 0 = same as origin/dev, 1 = differs (worktree or index), else error.
    const r = spawnSync("git", ["-C", top, "diff", "--quiet", "origin/dev", "--", gate], { encoding: "utf8" });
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
  // Fails closed: only exit 2 blocks, so an unreadable input or a crash blocks too.
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const command = input?.tool_input?.command ?? "";
    if (!/\bgh\b|merge/.test(command)) process.exit(0);
    const msg = decide(command, input?.cwd || process.cwd(), realDeps);
    if (msg) {
      console.error(msg);
      process.exit(2);
    }
  } catch (err) {
    console.error(`Blocked: the merge-gate check failed (${err.message}); fix the hook, don't work around it.`);
    process.exit(2);
  }
}
