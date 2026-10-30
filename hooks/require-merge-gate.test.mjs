// Gate tests for require-merge-gate.mjs. Run: node --test ~/.claude/hooks/
import { test } from "node:test";
import assert from "node:assert/strict";
import { addsSizeLabel, decide, segments } from "./require-merge-gate.mjs";

const GATED = "/repos/gated";
const deps = (files = [], same = true) => ({
  isGated: (d) => d === GATED || d.startsWith(GATED + "/"),
  changedFiles: () => files,
  gateMatchesMain: () => same,
});
const blocked = (cmd, cwd = GATED, d = deps()) => decide(cmd, cwd, d) !== null;

test("raw merges are blocked in a gated repo, in every spelling", () => {
  for (const cmd of [
    "gh pr merge 12 --merge",
    "gh  pr merge 12",
    "gh -R o/r pr merge 12",
    "gh --repo=o/r pr merge 12",
    "GH_TOKEN=x gh pr merge 12",
    "git fetch && gh pr merge 12",
    "echo $(gh pr merge 12)",
    "gh api -X PUT repos/o/r/pulls/12/merge",
  ])
    assert.ok(blocked(cmd), cmd);
});

test("cd into a gated repo is followed, from any starting directory", () => {
  assert.ok(blocked("cd /repos/gated && gh pr merge 12", "/elsewhere"));
  assert.ok(blocked("cd gated && gh pr merge 12", "/repos"));
  assert.ok(!blocked("cd /elsewhere && gh pr merge 12", GATED));
});

test("other gh commands and mentions inside quotes are allowed", () => {
  for (const cmd of [
    "gh pr view 12",
    "gh pr checks 12",
    "gh api repos/o/r/pulls/12",
    "git commit -m 'never run gh pr merge'",
    `python3 - <<'EOF'\ns.replace("gh pr merge", "x")\nEOF`,
    "npm run merge -- 12",
  ])
    assert.ok(!blocked(cmd), cmd);
});

test("repos without the gate are unaffected", () => {
  assert.ok(!blocked("gh pr merge 12 --merge", "/repos/plain"));
});

test("the gate may merge a PR that doesn't touch gate tooling", () => {
  assert.equal(decide("npm run merge -- 12 --merge", GATED, deps(["src/a.ts", "docs/x.md"])), null);
});

test("the gate may not merge a PR that edits the gate, CI, hooks or package.json", () => {
  for (const f of [
    "scripts/merge-gate.mjs",
    "scripts/merge-gate.test.mjs",
    ".github/workflows/ci.yml",
    ".githooks/pre-push",
    "package.json",
    "REVIEW.md",
  ]) {
    assert.match(decide("npm run merge -- 12 --merge", GATED, deps(["src/a.ts", f])), /edits the merge gate/, f);
    assert.match(
      decide("node scripts/merge-gate.mjs 12 --merge", GATED, deps([f])),
      /edits the merge gate/,
      f,
    );
  }
});

test("if the PR's files can't be listed, the merge is blocked", () => {
  const d = { ...deps(), changedFiles: () => { throw new Error("offline"); } };
  assert.match(decide("npm run merge -- 12 --merge", GATED, d), /couldn't list/);
});

test("segments keeps quoted text as one token and splits on operators", () => {
  assert.deepEqual(segments(`a "b c" && d; e | f`), [["a", "b c"], ["d"], ["e"], ["f"]]);
});

test("a gated repo named by -R, GH_REPO or an API path is blocked from any directory", () => {
  for (const cmd of [
    "gh -R abhishek140389/content-sentinel-agent pr merge 12",
    "gh --repo=abhishek140389/content-sentinel-agent pr merge 12",
    "GH_REPO=abhishek140389/content-sentinel-agent gh pr merge 12",
    "gh api -X PUT repos/abhishek140389/content-sentinel-agent/pulls/12/merge",
  ])
    assert.ok(blocked(cmd, "/elsewhere"), cmd);
  assert.ok(!blocked("gh -R someone/other pr merge 12", "/elsewhere"));
});

test("env, command and sh -c wrappers don't hide a raw merge", () => {
  for (const cmd of ["env gh pr merge 12", "command gh pr merge 12", 'bash -c "gh pr merge 12"', "sh -c 'cd /repos/gated && gh pr merge 12'"])
    assert.ok(blocked(cmd, cmd.startsWith("sh") ? "/elsewhere" : GATED), cmd);
});

test("the gate may not merge when the local gate differs from origin/main", () => {
  assert.match(decide("npm run merge -- 12 --merge", GATED, deps(["src/a.ts"], false)), /differs from origin\/main/);
  const d = { ...deps(), gateMatchesMain: () => { throw new Error("no origin/main"); } };
  assert.match(decide("npm run merge -- 12 --merge", GATED, d), /couldn't compare/);
});

test("adding the large-pr label is blocked in a gated repo, in every spelling", () => {
  for (const cmd of [
    "gh pr edit 12 --add-label large-pr",
    "gh pr edit 12 --add-label bug,large-pr",
    "gh pr edit 12 --add-label=large-pr",
    "gh pr edit 12 --add-label 'Large-PR'",
    "gh pr create --title t --body b --label large-pr",
    "gh pr create -l large-pr",
    "gh issue edit 12 --add-label large-pr",
    "gh -R abhishek140389/content-sentinel-agent pr edit 12 --add-label large-pr",
    "gh api -X POST repos/abhishek140389/content-sentinel-agent/issues/12/labels -f 'labels[]=large-pr'",
    'bash -c "gh pr edit 12 --add-label large-pr"',
    "env gh pr edit 12 --add-label large-pr",
  ])
    assert.ok(blocked(cmd, cmd.includes("-R") || cmd.includes("repos/") ? "/elsewhere" : GATED), cmd);
});

test("other label edits, other repos and mere mentions of large-pr are allowed", () => {
  for (const cmd of [
    "gh pr edit 12 --add-label bug",
    "gh pr edit 12 --remove-label large-pr",
    "gh pr edit 12 --title 'split the large-pr'",
    "gh pr view 12 --json labels",
    "gh label list",
    "git commit -m 'add the large-pr label'",
  ])
    assert.ok(!blocked(cmd), cmd);
  assert.ok(!blocked("gh pr edit 12 --add-label large-pr", "/repos/plain"));
  assert.equal(addsSizeLabel(["ls"]), false);
});
