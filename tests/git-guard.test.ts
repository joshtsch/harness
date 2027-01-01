import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { commitGuardViolations, repositorySlug, unlabeledIssueCreations, parsePushInvocations, pushGuardViolation, forbiddenStagedPath, parseCommitInvocation, parsePublishBodies, publishBodyViolations, publishGuardViolations } from "../src/git-guard.js";

const clean = { branch: "claude/1-change", stagedPaths: ["src/a.ts"], stagedDiff: "+const a = 1;\n", stagesChanges: false };

describe("git commit guard", () => {
  it("finds the repository a command commits in", () => {
    expect(parseCommitInvocation("git status", "/repo")).toBeUndefined();
    expect(parseCommitInvocation("git log --grep commit", "/repo")).toBeUndefined();
    expect(parseCommitInvocation("git commit -m 'msg'", "/repo")).toEqual({ directory: "/repo", stagesChanges: false });
    expect(parseCommitInvocation("git -C ../child commit -F msg.txt", "/repo/sub")).toEqual({ directory: "/repo/child", stagesChanges: false });
    expect(parseCommitInvocation("cd /work/tree && git commit -m 'x'", "/repo")?.directory).toBe("/work/tree");
    expect(parseCommitInvocation("git commit --amend --no-edit", "/repo")?.stagesChanges).toBe(false);
    expect(parseCommitInvocation('git -C "/path/with space" commit -m x', "/repo")?.directory).toBe("/path/with space");
    expect(parseCommitInvocation('git -c user.name="A B" commit -m x', "/repo")?.directory).toBe("/repo");
    expect(parseCommitInvocation("cd ../child; git commit -m x", "/repo/harness")?.directory).toBe("/repo/child");
    expect(parseCommitInvocation("FOO=1 git commit -m x 2>&1 | tail -1", "/repo")).toEqual({ directory: "/repo", stagesChanges: false });
    expect(parseCommitInvocation("git commit -F - <<'EOF'\nfix: add -a file.ts\n\ngit add x\nEOF\necho done", "/repo")).toEqual({ directory: "/repo", stagesChanges: false });
    expect(parseCommitInvocation("echo 'git commit' > note.txt", "/repo")).toBeUndefined();
  });

  it("flags commands that stage and commit in one step", () => {
    expect(parseCommitInvocation("git add -A && git commit -m 'x'", "/repo")?.stagesChanges).toBe(true);
    expect(parseCommitInvocation("git commit -am 'x'", "/repo")?.stagesChanges).toBe(true);
    expect(parseCommitInvocation("git commit --all -m 'x'", "/repo")?.stagesChanges).toBe(true);
    expect(parseCommitInvocation("git commit -m 'add -a flag'", "/repo")?.stagesChanges).toBe(false);
    expect(parseCommitInvocation("git commit -m x .env", "/repo")?.stagesChanges).toBe(true);
    expect(parseCommitInvocation("git commit -m x -- src/a.ts", "/repo")?.stagesChanges).toBe(true);
    expect(parseCommitInvocation("git commit -o -m x", "/repo")?.stagesChanges).toBe(true);
  });

  it("blocks local configuration and environment files but not the example", () => {
    expect(forbiddenStagedPath("projects.local.yml")).toBe(true);
    expect(forbiddenStagedPath("app/.env")).toBe(true);
    expect(forbiddenStagedPath(".env.local")).toBe(true);
    expect(forbiddenStagedPath("config/app.env")).toBe(true);
    expect(forbiddenStagedPath(".env.example")).toBe(false);
    expect(forbiddenStagedPath("app/.env.op")).toBe(false);
    expect(forbiddenStagedPath(".env.op.local")).toBe(true);
    expect(forbiddenStagedPath("docs/env.md")).toBe(false);
  });

  it("allows a references-only .env.op and blocks any other line by number", () => {
    const references = "TF_CLOUD_ORGANIZATION=op://tsches-home/runtime/TF_CLOUD_ORGANIZATION\n\nCLOUDFLARE_API_TOKEN=op://tsches-home/runtime/CLOUDFLARE_API_TOKEN\n";
    expect(commitGuardViolations({ ...clean, stagedPaths: ["app/.env.op"], stagedReferences: { "app/.env.op": references } })).toEqual([]);
    const pasted = "PORT=op://p/runtime/PORT\nPORT=pasted-value\nOTHER=op://p/runtime/WRONG\n# comment";
    const [violation] = commitGuardViolations({ ...clean, stagedPaths: [".env.op"], stagedReferences: { ".env.op": pasted } });
    expect(violation).toContain("fix line 2, 3, 4");
    expect(violation).not.toContain("pasted-value");
    expect(commitGuardViolations({ ...clean, stagedPaths: [".env.op"] })).toEqual([".env.op: cannot read its staged content; unstage it"]);
  });

  it("reports each violation", () => {
    expect(commitGuardViolations(clean)).toEqual([]);
    expect(commitGuardViolations({ ...clean, branch: "main" })).toEqual(["commits on main are not allowed; create a feature branch"]);
    expect(commitGuardViolations({ ...clean, stagedPaths: [".env"] })).toEqual([".env must never be committed; unstage it"]);
    expect(commitGuardViolations({ ...clean, stagesChanges: true })[0]).toContain("separate command");
    expect(commitGuardViolations({ ...clean, whitespaceErrors: "a.md:3: leftover conflict marker\n" })[0]).toContain("a.md:3: leftover conflict marker");
    expect(commitGuardViolations({ ...clean, stagedDiff: `+${["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" ")}\n` })).toEqual(["likely private-key in the staged diff; inspect it locally and remove it"]);
  });
});

describe("git push guard", () => {
  const verdict = (command: string, branch = "claude/1-x") => parsePushInvocations(command, "/repo").map((push) => pushGuardViolation(push, branch) !== undefined);

  it.each([
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin +claude/1-x:refs/heads/main",
    "git -C /work push -u origin master",
    "git push --force origin main",
    "git push origin :main",
    "git push --all origin",
    "git push --mirror",
    "pnpm test && git push origin main",
    "cd . && \\\n git push origin main",
    "if true; then git push origin main; fi",
    "for x in 1; do git push origin main; done",
    "! git push origin main",
    "{ git push origin main; }",
    "time git push origin main",
    "env -u FOO A=1 git push origin main",
    "timeout -k 5 60 git push origin main",
    "nohup git push origin main",
    "sudo -u me git push origin main",
    "git push origin :",
    "git push origin 'refs/heads/*'",
    "git push origin 'refs/heads/*:refs/heads/*'",
    "git push origin HEAD:heads/main",
    "# don't\ngit push origin main",
    'OUT="$(git push origin main 2>&1)"',
    "OUT=$(git push origin main)",
    'echo "a `git push origin main` b"',
    'echo "$(echo "$(git push origin main)")"',
    'echo "$(cat <<\'EOF\'\nit\'s ) "#1"\nEOF\n)"; git push origin main',
    'echo "$((1 << 2))" && git push origin main',
  ])("blocks %s", (command) => expect(verdict(command)).toEqual([true]));

  it.each([
    "git push -u origin claude/1-x",
    "git push origin main:claude/1-x",
    "git push origin feature/main",
    "git push origin --tags",
    "git push -o main origin claude/1-x",
    "git push",
    "git push origin feat # rebased on main",
    "git push origin 'refs/heads/claude/*'",
    "git push origin 'refs/tags/*'",
    "git push origin claude/1-x -o '$(git push origin main)'",
  ])("allows %s from a feature branch", (command) => expect(verdict(command)).toEqual([false]));

  it("judges a push without a refspec by the checked-out branch", () => {
    expect(verdict("git push", "main")).toEqual([true]);
    expect(verdict("git push origin HEAD", "main")).toEqual([true]);
    expect(verdict("git push origin claude/1-x", "main")).toEqual([false]);
    expect(verdict("git push origin --tags", "main")).toEqual([false]);
    expect(verdict("git commit -m 'git push origin main'")).toEqual([]);
    expect(verdict('git push origin "$(git branch --show-current)"', "main")).toEqual([true]);
    expect(parsePushInvocations("cd /work && git push", "/repo")[0]!.directory).toBe("/work");
    expect(parsePushInvocations('ROOT="$(cd /other && pwd)" && git push', "/repo")[0]!.directory).toBe("/repo");
    expect(parsePushInvocations("cd ~/work && git push", "/repo")[0]!.directory).toBe(join(homedir(), "work"));
  });

  it("follows a branch the command checks out before pushing", () => {
    const checkedOut = (command: string) => parsePushInvocations(command, "/repo")[0]!.checkedOut;
    expect(checkedOut("git switch -c x && git push -u origin HEAD")).toEqual({ name: "x", certain: true });
    expect(checkedOut("git switch main && git merge x && git push")).toEqual({ name: "main", certain: true });
    expect(checkedOut("git checkout -b x main && git push")).toEqual({ name: "x", certain: true });
    expect(checkedOut("git checkout x && git push")).toEqual({ name: "x", certain: false });
    expect(checkedOut("git switch - && git push")).toEqual({ name: "@{-1}", certain: false });
    expect(checkedOut("git checkout -- a.ts && git push")).toBeUndefined();
    expect(checkedOut("git -C /other switch main; git push")).toBeUndefined();
  });
});

describe("git guard hook", () => {
  const hook = (command: string, cwd: string) => {
    const { status, stderr } = spawnSync(process.execPath, [resolve(import.meta.dirname, "../scripts/claude-hooks/git-guard.mjs")], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: "utf8" });
    return { status, stderr };
  };

  it("judges pushes and merges by real repository state", async () => {
    const directory = await mkdtemp(join(tmpdir(), "git-guard-"));
    const git = (...args: string[]) => {
      const result = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: directory, encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
    };
    try {
      git("init", "-q", "-b", "main");
      await writeFile(join(directory, "a.md"), "a\n");
      git("add", "."); git("commit", "-qm", "a"); git("switch", "-qc", "theirs");
      await writeFile(join(directory, "b.md"), "trailing \n");
      git("add", "."); git("commit", "-qm", "b"); git("switch", "-q", "main");
      expect(hook("git switch -c x && git push -u origin HEAD", directory).status).toBe(0);
      expect(hook("git checkout a.md && git push", directory).status).toBe(2);
      expect(hook("git checkout theirs && git push", directory).status).toBe(0);
      expect(hook('cd "$WT" && git push', directory).stderr).toContain("use a literal path");
      git("switch", "-qc", "ours");
      expect(hook("git switch main && git merge theirs && git push", directory).status).toBe(2);
      git("merge", "-q", "--no-ff", "--no-commit", "theirs");
      expect(hook("git commit -m merge", directory).status).toBe(0);
      await writeFile(join(directory, "b.md"), "<<<<<<< ours\n");
      git("add", ".");
      expect(hook("git commit -m merge", directory).stderr).toContain("leftover conflict marker");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([
    ["git push origin main", 2, "push guard blocked"],
    ["gh issue create -t x -b hi", 2, "--label needs-triage"],
    ["gh issue create -R upstream/tool -t x -b hi", 0, ""],
    ['gh issue create -R "$REPO" -t x -b hi', 2, "--label needs-triage"],
    ["git push -u origin claude/1-x", 0, ""],
  ])("runs the guard for %s", (command, status, message) => {
    const result = hook(command, tmpdir());
    expect(result.status).toBe(status);
    expect(result.stderr).toContain(message);
  }, 30_000);
});

describe("gh issue create guard", () => {
  it("finds issues filed without a workflow label", () => {
    expect(unlabeledIssueCreations("gh issue create --title T --body-file b.md", "/repo")).toEqual([{ directory: "/repo" }]);
    expect(unlabeledIssueCreations("gh issue create -l bug -t T -R o/r", "/repo")).toEqual([{ directory: "/repo", repository: "o/r" }]);
    expect(unlabeledIssueCreations("if true; then gh issue create -t T; fi", "/repo")).toHaveLength(1);
    expect(unlabeledIssueCreations('URL="$(gh issue create -t x -b hi)"', "/repo")).toHaveLength(1);
    const body = `--body "$(cat <<'EOF'\nSay "see #12" (or don't).\nEOF\n)"`;
    expect(parsePublishBodies(`gh issue create ${body} --label needs-triage`, "/repo")).toEqual([{ text: expect.stringContaining('Say "see #12" (or don\'t).') }]);
    for (const flags of [`${body} --label needs-triage`, "--body $(cat b.md) --label needs-triage", "--label needs-triage", "--label \\\n needs-triage", "--label=enhancement,ready-for-agent", "-l bug -l ready-for-human", "-lneeds-triage", '-t "say \\"hi\\"" --label needs-triage']) {
      expect(unlabeledIssueCreations(`gh -R o/r issue create ${flags} -b B`, "/repo"), flags).toEqual([]);
    }
    expect(unlabeledIssueCreations("gh issue list && gh pr create -t 'issue create'", "/repo")).toEqual([]);
  });

  it("compares repositories by owner and name", () => {
    for (const reference of ["O/r", "github.com/o/r", "git@github.com:o/r.git", "https://github.com/o/r"]) expect(repositorySlug(reference)).toBe("o/r");
  });
});

describe("gh publication guard", () => {
  it("finds inline and file bodies of issue and change-request publications", () => {
    expect(parsePublishBodies("gh issue list --label bug", "/repo")).toEqual([]);
    expect(parsePublishBodies("gh pr view 12 --comments", "/repo")).toEqual([]);
    expect(parsePublishBodies("gh issue create --title T --body-file notes/body.md", "/repo")).toEqual([{ file: "/repo/notes/body.md" }]);
    expect(parsePublishBodies("cd /work && gh pr create -F pr.md --title T", "/repo")).toEqual([{ file: "/work/pr.md" }]);
    expect(parsePublishBodies("gh pr comment 3 --body-file=-", "/repo")).toEqual([{ file: "-" }]);
    expect(parsePublishBodies("gh issue comment 5 -b 'Looks *good*'", "/repo")).toEqual([{ text: "Looks *good*" }]);
    expect(parsePublishBodies("gh pr edit 7 --body='## Summary'", "/repo")).toEqual([{ text: "## Summary" }]);
    expect(parsePublishBodies("gh -R owner/repo issue create -b hi", "/repo")).toEqual([{ text: "hi" }]);
    expect(parsePublishBodies("gh --repo=owner/repo pr comment 1 -F c.md", "/repo")).toEqual([{ file: "/repo/c.md" }]);
    expect(parsePublishBodies("gh issue edit 5 --body-file ~/b.md", "/repo")).toEqual([{ file: join(homedir(), "b.md") }]);
  });

  it("reports markdown and sensitive-content findings with their source", () => {
    expect(publishGuardViolations("body.md", "## Summary\n\nAll good.\n")).toEqual([]);
    expect(publishGuardViolations("body.md", "```sh\nunclosed\n")[0]).toMatch(/^body\.md:\d+: /);
    expect(publishGuardViolations("the inline body", `Contact ${["someone", "acme-mail.io"].join("@")}`)).toContain("likely email in the inline body; remove it before publishing");
  });

  it("blocks bodies it cannot check and checks readable files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "publish-guard-"));
    const body = join(directory, "body.md");
    await writeFile(body, "## Summary\n\nDone.\n");
    expect(await publishBodyViolations({ file: body })).toEqual([]);
    expect(await publishBodyViolations({ file: "-" })).toEqual(["the body comes from standard input; save it to a file and pass --body-file <path>"]);
    expect(await publishBodyViolations({ file: join(directory, "missing.md") })).toEqual([`cannot read ${join(directory, "missing.md")}; check the --body-file path`]);
    expect(await publishBodyViolations({ text: "plain" })).toEqual([]);
  });
});
