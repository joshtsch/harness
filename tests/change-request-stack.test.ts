import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stackMembers, stackTips, stackViolation, type OpenChangeRequest } from "../src/change-request-stack.js";
import { parseChangeRequestCreations } from "../src/git-guard.js";

const request = (headRefName: string, baseRefName: string, extra: Partial<OpenChangeRequest> = {}): OpenChangeRequest => ({ number: 1, url: `https://example.test/${headRefName}`, headRefName, baseRefName, isDraft: false, isCrossRepository: false, author: { is_bot: false }, ...extra });
const none = new Set<string>();

describe("change request stack", () => {
  it("finds the top of each stack", () => {
    const stack = [request("a", "main"), request("b", "a"), request("c", "b")];
    expect(stackTips(stack).map(({ headRefName }) => headRefName)).toEqual(["c"]);
    expect(stackTips([...stack, request("d", "main")]).map(({ headRefName }) => headRefName)).toEqual(["c", "d"]);
  });

  it("leaves out drafts, forks, bots and parallel branches", () => {
    const open = [request("draft", "main", { isDraft: true }), request("fork", "main", { isCrossRepository: true }), request("bot", "main", { author: { is_bot: true } }), request("fix", "main"), request("work", "main")];
    expect(stackMembers(open, new Set(["fix"])).map(({ headRefName }) => headRefName)).toEqual(["work"]);
  });

  it("flags a branch that skips the stack but not the bottom of its own", () => {
    const members = stackMembers([request("a", "main"), request("b", "a")], none);
    expect(stackViolation({ branch: "new", members })).toContain("b (https://example.test/b)");
    expect(stackViolation({ branch: "a", members })).toBeUndefined();
    expect(stackViolation({ branch: "new", members: [] })).toBeUndefined();
  });

  it("parses change request creations", () => {
    expect(parseChangeRequestCreations("cd /w && gh pr create -B main --head=x --title 'a b'", "/r")).toEqual([{ directory: "/w", base: "main", head: "x" }]);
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
    writeFileSync(join(root, "gh"), `#!/bin/sh\necho '${JSON.stringify([request("waiting", "main")])}'\n`, { mode: 0o755 });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const hook = (command: string) => spawnSync(process.execPath, [resolve("scripts/claude-hooks/git-guard.mjs")], { input: JSON.stringify({ cwd: repository, tool_input: { command } }), encoding: "utf8", env: { ...process.env, PATH: `${root}:${process.env.PATH}` } });

  it("blocks a change request that skips the stack until it is stacked or recorded as parallel", () => {
    const blocked = hook("gh pr create --title x");
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain("waiting (https://example.test/waiting)");
    expect(hook("gh pr create --base waiting --title x").status).toBe(0);
    git("config", "branch.new.harness-parallel", "sign-in is broken on main");
    expect(hook("gh pr create --base main --title x").status).toBe(0);
  }, 30_000);

  it("blocks a directory it cannot resolve", () => {
    expect(hook('cd "$W" && gh pr create --title x').stderr).toContain("literal path");
  }, 30_000);
});
