// Gate tests for block-direct-main-push.mjs. Run: node --test ~/.claude/hooks/
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decide } from "./block-direct-main-push.mjs";

const deps = (cur = "feature", target = cur) => ({ currentBranch: () => cur, pushTarget: () => target });
const blocked = (cmd, d = deps()) => decide(cmd, "/repo", d) !== null;

test("an explicit main or master destination is blocked in every spelling", () => {
  for (const cmd of [
    "git push origin main",
    "git push origin master",
    "git push origin +main",
    "git push origin HEAD:main",
    "git push origin HEAD:refs/heads/main",
    "git push origin feature:refs/heads/main",
    "git push --force origin main",
    "git push -f origin main",
    "git push --force-with-lease origin main",
    "git push origin :main",
    "git push origin --delete main",
    "git push -u origin main",
    "git push origin feature main",
    "git push origin -- main",
    "git -C /x push origin main",
    "git -c push.default=current push origin main",
    "git push --repo origin origin main",
    "git push origin HEAD:heads/main",
    "git push origin @:main",
    "git push origin main>/dev/null",
    "git push origin main 2>&1",
    "timeout 60 git push origin main",
    "timeout -k 5 60 git push origin main",
    "/usr/bin/git push origin main",
    "nice -n 5 git push origin main",
    "nohup git push origin main",
    "bash -lc 'git push origin main'",
    "zsh -ec 'git push origin main'",
  ])
    assert.ok(blocked(cmd), cmd);
});

test("pushes that update every branch are blocked", () => {
  for (const cmd of [
    "git push --all",
    "git push origin --all",
    "git push --mirror",
    "git push --branches origin",
    "git push origin :",
    "git push origin 'refs/heads/*:refs/heads/*'",
    "git push origin 'refs/heads/*'",
    "git push --prune origin 'refs/heads/*:refs/heads/*'",
  ])
    assert.ok(blocked(cmd), cmd);
});

test("no refspec or HEAD: blocked on main, or when the branch's push target is main", () => {
  for (const cmd of ["git push", "git push origin", "git push --force", "git push -f origin", "git push origin HEAD", "git push origin +HEAD", "git push origin @"]) {
    assert.ok(blocked(cmd, deps("main")), cmd);
    assert.ok(blocked(cmd, deps("master")), cmd);
    assert.ok(blocked(cmd, deps("feature", "main")), `${cmd} (feature tracking main)`);
    assert.ok(!blocked(cmd, deps("feature")), `${cmd} (feature)`);
    assert.ok(!blocked(cmd, deps(null, null)), `${cmd} (unknown branch)`);
  }
});

test("pushes to other branches are allowed", () => {
  for (const cmd of [
    "git push origin feature",
    "git push -u origin chore/housekeeping",
    "git push --force-with-lease origin fix/main-menu",
    "git push origin main:feature",
    "git push origin mainline",
    "git push origin refs/heads/maintenance",
    "git push origin --tags",
    "git push origin v1.2.0",
    "git push origin HEAD:refs/tags/main-release",
    "git push origin HEAD:heads/feature",
    "timeout 60 git push origin feature",
    "git push origin feature 2>&1",
  ])
    assert.ok(!blocked(cmd), cmd);
});

test("text outside the push itself never matches", () => {
  for (const cmd of [
    'git commit -m "false on main" && git push origin feature',
    "echo 'git push origin main'",
    "git log main..feature && git push origin feature",
    "gh pr create --base main --head feature",
    "git commit -F - <<'EOF'\ngit push origin main\nEOF\ngit push origin feature",
  ])
    assert.ok(!blocked(cmd), cmd);
});

test("compound commands, wrappers and cd are followed", () => {
  for (const cmd of [
    "git add . && git commit -m x && git push origin main",
    "npm test; git push origin main",
    'bash -c "git push origin main"',
    "env GIT_TRACE=1 git push origin main",
    "GIT_SSH_COMMAND=ssh git push origin main",
    "git commit -F - <<'EOF'\ndon't break\nEOF\ngit push origin main",
  ])
    assert.ok(blocked(cmd), cmd);
  const seen = [];
  const d = { currentBranch: (dir) => (seen.push(dir), "main"), pushTarget: () => "main" };
  assert.ok(decide("cd sub && git push", "/repo", d));
  assert.equal(seen[0], "/repo/sub");
  seen.length = 0;
  assert.ok(decide("git -C other push", "/repo", d));
  assert.equal(seen[0], "/repo/other");
});

test("the hook script exits 2 on a block and 0 otherwise", () => {
  const sh = path.join(path.dirname(fileURLToPath(import.meta.url)), "block-direct-main-push.sh");
  const run = (command) =>
    spawnSync("bash", [sh], { input: JSON.stringify({ tool_input: { command }, cwd: "/" }), encoding: "utf8" });
  const b = run("git push origin HEAD:refs/heads/main");
  assert.equal(b.status, 2);
  assert.match(b.stderr, /Blocked: direct push to main/);
  assert.equal(run("git push origin feature").status, 0);
  assert.equal(run("ls").status, 0);
  const bad = spawnSync("bash", [sh], { input: "not json", encoding: "utf8" });
  assert.equal(bad.status, 2, "unreadable input fails closed");
});

test("<< that is not a heredoc never hides the commands after it", () => {
  for (const cmd of [
    'echo "a<<b"\ngit push origin main',
    "echo $((x<<y))\ngit push origin main",
    "# a<<b\ngit push origin main",
    "cat <<END-MSG\nhi\nEND-MSG\ngit push origin main",
    "cat <<\\EOF\ndon't\nEOF\ngit push origin main",
    "cat <<A <<B\na\nA\nb\nB\ngit push origin main",
    "cat <<<'x<<y'\ngit push origin main",
    "cat <<EOF\nno terminator\ngit push origin main",
  ])
    assert.ok(blocked(cmd), JSON.stringify(cmd));
});

test("a heredoc read by a shell is commands; one read by anything else is data", () => {
  for (const cmd of ["bash <<'EOF'\ngit push origin main\nEOF", "sh -s <<EOF\ngit push origin main\nEOF", "ssh host <<EOF\ngit push origin main\nEOF"])
    assert.ok(blocked(cmd), JSON.stringify(cmd));
  for (const cmd of ["cat > f <<'EOF'\ngit push origin main\nEOF", "git commit -F - <<'EOF'\ngit push origin main\nEOF"])
    assert.ok(!blocked(cmd), JSON.stringify(cmd));
});

test("prefix commands with value options are unwrapped", () => {
  for (const cmd of ["env -u FOO git push origin main", "sudo -u me git push origin main", "timeout --signal KILL 60 git push origin main", "/bin/bash -c 'git push origin main'"])
    assert.ok(blocked(cmd), cmd);
});

test("shell syntax around a push doesn't hide it (third review)", () => {
  for (const cmd of [
    "if true; then git push origin main; fi",
    "for b in x; do git push origin main; done",
    "{ git push origin main; }",
    "! git push origin main",
    "cat <<'EOF' | bash\ngit push origin main\nEOF",
    "<<'EOF' bash\ngit push origin main\nEOF",
    "eval git push origin main",
    'echo "$(git push origin main)"',
    'x="`git push origin main`"',
    'echo "\\"" ; git push origin main ; echo "x"',
    "git \\\n  push origin main",
    "bash <<< 'git push origin main'",
  ])
    assert.ok(blocked(cmd), JSON.stringify(cmd));
  for (const cmd of [
    'git commit -m "a \\"b; git push origin main; c\\""',
    "curl http://x/a#main && git push origin feature",
    "git commit -m \"$(cat <<'EOF'\ngit push origin main\nEOF\n)\" && git push origin feature",
    "cat <<<'git push origin main'",
  ])
    assert.ok(!blocked(cmd), JSON.stringify(cmd));
});
