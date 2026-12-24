import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { otherRoots, stackTips, waitingWork, type OpenChangeRequest } from "../src/change-request-stack.js";
import { parseChangeRequestCreations } from "../src/git-guard.js";

const request = (headRefName: string, baseRefName: string, extra: Partial<OpenChangeRequest> = {}): OpenChangeRequest => ({ url: `https://example.test/${headRefName}`, headRefName, baseRefName, isDraft: false, isCrossRepository: false, author: { is_bot: false }, ...extra });
const tips = (open: OpenChangeRequest[], { parallel = [] as string[], merged = [] as string[], branch = undefined as string | undefined } = {}) => stackTips(waitingWork(open, "main", new Set(parallel), new Set(merged)), branch).map((tip) => tip.branch);

describe("change request stack", () => {
  it("finds the top of each stack", () => {
    const stack = [request("a", "main"), request("b", "a"), request("c", "b")];
    expect(tips(stack)).toEqual(["c"]);
    expect(tips([...stack, request("d", "main")])).toEqual(["c", "d"]);
  });

  it("leaves out drafts, forks, bots and parallel branches", () => {
    const open = [request("draft", "main", { isDraft: true }), request("fork", "main", { isCrossRepository: true }), request("bot", "main", { author: { is_bot: true } }), request("fix", "main"), request("work", "main")];
    expect(tips(open, { parallel: ["fix"] })).toEqual(["work"]);
  });

  it("keeps one stack whole across a draft in the middle", () => {
    const open = [request("a", "main"), request("b", "a", { isDraft: true }), request("c", "b")];
    expect(tips(open)).toEqual(["c"]);
    expect(tips(open, { branch: "a" })).toEqual([]);
  });

  it("ignores promotions of the default branch and stacks on another long-lived branch", () => {
    const open = [request("main", "production"), request("hotfix", "release/1.x"), request("above", "merged-below")];
    expect(otherRoots(open, "main")).toEqual(["release/1.x", "merged-below"]);
    expect(tips(open, { merged: ["merged-below"] })).toEqual(["above"]);
  });

  it("leaves out a branch and the work on top of it", () => {
    const open = [request("a", "main"), request("b", "a")];
    expect(tips(open, { branch: "new" })).toEqual(["b"]);
    expect(tips(open, { branch: "a" })).toEqual([]);
  });

  it("parses change request creations", () => {
    expect(parseChangeRequestCreations("cd /w && gh pr create -B main --head=x --title 'a b'", "/r")).toEqual([{ directory: "/w", base: "main", head: "x" }]);
    expect(parseChangeRequestCreations("gh pr create -Bwaiting -H=x -Ro/r", "/r")).toEqual([{ directory: "/r", base: "waiting", head: "x", repository: "o/r" }]);
    expect(parseChangeRequestCreations("gh pr create --title -Base --body 'x=1'", "/r")).toEqual([{ directory: "/r" }]);
    expect(parseChangeRequestCreations("gh -R o/r pr new", "/r")).toEqual([{ directory: "/r", repository: "o/r" }]);
    expect(parseChangeRequestCreations("gh pr view 1; gh issue create; echo 'gh pr create'", "/r")).toEqual([]);
  });
});

describe("stack guard hook", () => {
  let root: string;
  let repository: string;
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, ...args], { stdio: "pipe" });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "stack-guard-"));
    repository = join(root, "repo");
    mkdirSync(repository);
    git("init", "--initial-branch=new");
    // `gh repo view` names the repository after its argument, or "local" without one; both default to trunk.
    writeFileSync(join(root, "gh"), `#!/bin/sh
if [ "$1" = repo ]; then case "$3" in --json) name=local;; *) name=$3;; esac; echo "{\\"url\\":\\"https://example.test/$name\\",\\"defaultBranchRef\\":{\\"name\\":\\"trunk\\"}}"
else echo '${JSON.stringify([request("waiting", "trunk")])}'; fi
`, { mode: 0o755 });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const hook = (command: string) => spawnSync(process.execPath, [resolve("scripts/claude-hooks/git-guard.mjs")], { input: JSON.stringify({ cwd: repository, tool_input: { command } }), encoding: "utf8", env: { ...process.env, PATH: `${root}:${process.env.PATH}` } });

  it("blocks a change request that skips the stack until it is stacked or recorded as parallel", () => {
    const blocked = hook("gh pr create --title x");
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain("waiting (https://example.test/waiting)");
    expect(hook("gh pr create --base waiting --title x").status).toBe(0);
    git("config", "branch.new.harness-parallel", "sign-in is broken on main");
    expect(hook("gh pr create --base trunk --title x").status).toBe(0);
  }, 30_000);

  it("checks the repository named with -R and asks for the worktree that holds its records", () => {
    git("config", "branch.new.harness-parallel", "sign-in is broken on main");
    const elsewhere = hook("gh pr create -R other --head new --base trunk --title x");
    expect(elsewhere.status).toBe(2);
    expect(elsewhere.stderr).toContain("run gh from the branch's worktree");
    expect(hook("gh pr create -R local --head new --base trunk --title x").status).toBe(0);
    expect(hook("gh pr create -R other --head new --base waiting --title x").status).toBe(0);
  }, 30_000);

  it("blocks a directory it cannot resolve", () => {
    expect(hook('cd "$W" && gh pr create --title x').stderr).toContain("literal path");
  }, 30_000);
});
