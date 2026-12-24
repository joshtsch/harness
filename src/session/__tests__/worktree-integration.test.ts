import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createProjectWorktree, readWorktreeBase, type CommandRunner, type WorktreeProject } from "../worktree.js";
import { fakeGhScript } from "./fake-gh.js";

const exec = promisify(execFile);
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@localhost", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@localhost" };
const run: CommandRunner = async (command, args) => {
  try {
    return { code: 0, ...await exec(command, args, { env }) };
  } catch (error: any) {
    return { code: typeof error.code === "number" ? error.code : 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
};
async function git(...args: string[]): Promise<string> {
  const result = await run("git", args);
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

describe("worktree branches and bases with real Git", () => {
  let root: string;
  let seed: string;
  let project: WorktreeProject;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "harness-worktree-test-"));
    seed = join(root, "seed");
    const remote = join(root, "origin.git");
    await git("init", "--bare", "--initial-branch=main", remote);
    await git("init", "--initial-branch=main", seed);
    await mkdir(join(seed, "scripts"));
    await writeFile(join(seed, "scripts/setup.sh"), "#!/bin/sh\nexit 0\n");
    await git("-C", seed, "add", ".");
    await git("-C", seed, "commit", "-m", "Fixture");
    await git("-C", seed, "remote", "add", "origin", remote);
    await git("-C", seed, "push", "origin", "main");
    await git("-C", seed, "switch", "-c", "feature/existing");
    await writeFile(join(seed, "existing"), "remote feature commit");
    await git("-C", seed, "add", ".");
    await git("-C", seed, "commit", "-m", "Existing feature");
    await git("-C", seed, "switch", "-c", "feature/base", "main");
    await writeFile(join(seed, "base"), "stacked base commit");
    await git("-C", seed, "add", ".");
    await git("-C", seed, "commit", "-m", "Stacked base");
    await git("-C", seed, "switch", "main");
    await git("-C", seed, "push", "origin", "feature/existing", "feature/base");
    project = { name: "example-project", path: join(root, "projects", "example-project"), defaultBranch: "main" };
    await git("clone", remote, project.path);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); await rm(root + "-worktrees", { recursive: true, force: true }); });
  const options = () => ({ harnessRoot: root, worktreesDirectory: root + "-worktrees", issueKey: "13", ticketTitle: "Track branches", run });

  it("tracks an existing remote branch and reads its configured stacked base", async () => {
    const result = await createProjectWorktree(project, { ...options(), branch: "feature/existing", base: "feature/base" });
    expect(await git("-C", result.path, "config", "--get", "harness.root")).toBe(await realpath(root));
    expect(await git("-C", result.path, "rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/feature/existing");
    expect(await readWorktreeBase(project.path, result.branch, run)).toBe("origin/feature/base");
    expect(await git("-C", result.path, "rev-parse", "HEAD")).toBe(await git("-C", seed, "rev-parse", "feature/existing"));
    expect(await createProjectWorktree(project, { ...options(), branch: "feature/existing" })).toMatchObject({ action: "existing", base: "origin/feature/base" });
  });

  it("detects deletion of the recorded remote base after fetch with prune", async () => {
    await createProjectWorktree(project, { ...options(), branch: "feature/existing", base: "feature/base" });
    await git("-C", seed, "push", "origin", "--delete", "feature/base");
    await expect(createProjectWorktree(project, { ...options(), branch: "feature/existing", refresh: true })).rejects.toThrow("recorded base origin/feature/base is unavailable");
    expect(await git("-C", project.path, "config", "--get", "branch.feature/existing.harness-base")).toBe("origin/feature/base");
  });

  it("creates a new branch from the requested base and refuses to overwrite it on reuse", async () => {
    const result = await createProjectWorktree(project, { ...options(), base: "origin/feature/base" });
    expect(result).toMatchObject({ action: "created", branch: "13-track-branches", base: "origin/feature/base" });
    expect(await git("-C", result.path, "rev-parse", "HEAD")).toBe(await git("-C", project.path, "rev-parse", "origin/feature/base"));
    await expect(createProjectWorktree(project, { ...options(), base: "main" })).rejects.toThrow("conflicts with recorded base");
  });

  it("attaches an existing local branch without resetting its commits", async () => {
    await git("-C", project.path, "switch", "-c", "feature/local", "main");
    await writeFile(join(project.path, "local"), "local commit");
    await git("-C", project.path, "add", ".");
    await git("-C", project.path, "commit", "-m", "Local feature");
    const head = await git("-C", project.path, "rev-parse", "HEAD");
    await git("-C", project.path, "switch", "main");
    const result = await createProjectWorktree(project, { ...options(), branch: "feature/local" });
    expect(await git("-C", result.path, "symbolic-ref", "--short", "HEAD")).toBe("feature/local");
    expect(await git("-C", result.path, "rev-parse", "HEAD")).toBe(head);
    expect(await readWorktreeBase(project.path, result.branch, run)).toBe("origin/main");
  });

  it("keeps a new branch untracked until its own origin branch exists", async () => {
    const result = await createProjectWorktree(project, options());
    expect((await run("git", ["-C", result.path, "rev-parse", "--abbrev-ref", "@{upstream}"])).code).not.toBe(0);
    await git("-C", result.path, "push", "origin", result.branch);
    await expect(createProjectWorktree(project, options())).resolves.toMatchObject({ action: "existing", branch: result.branch, base: "origin/main" });
    expect(await git("-C", result.path, "rev-parse", "--abbrev-ref", "@{upstream}")).toBe(`origin/${result.branch}`);
  });

  it("refuses a different branch or unrelated repository at the existing path", async () => {
    const result = await createProjectWorktree(project, options());
    await expect(createProjectWorktree(project, { ...options(), branch: "feature/existing" })).rejects.toThrow("not the requested worktree");
    await git("-C", project.path, "worktree", "remove", result.path);
    await git("init", "--initial-branch=13-track-branches", result.path);
    await writeFile(join(result.path, "fixture"), "unrelated");
    await git("-C", result.path, "add", ".");
    await git("-C", result.path, "commit", "-m", "Unrelated");
    await expect(createProjectWorktree(project, options())).rejects.toThrow("not the requested worktree");
  });

  it("sets a missing upstream without discarding local commits and refuses conflicting upstreams", async () => {
    await git("-C", project.path, "switch", "--no-track", "-c", "feature/existing", "origin/feature/existing");
    await writeFile(join(project.path, "unpublished"), "local feature commit");
    await git("-C", project.path, "add", ".");
    await git("-C", project.path, "commit", "-m", "Unpublished");
    const head = await git("-C", project.path, "rev-parse", "HEAD");
    await git("-C", project.path, "switch", "main");
    const result = await createProjectWorktree(project, { ...options(), branch: "feature/existing" });
    expect(await git("-C", result.path, "rev-parse", "HEAD")).toBe(head);
    expect(await git("-C", result.path, "rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/feature/existing");
    await git("-C", project.path, "branch", "--set-upstream-to=origin/main", "feature/existing");
    await expect(createProjectWorktree(project, { ...options(), branch: "feature/existing" })).rejects.toThrow("tracks a different upstream");
  });

  it("refuses invalid branch names, a default-branch worktree, and absent bases", async () => {
    for (const branch of ["main", "../escape", "@{-1}", "--force"]) {
      await expect(createProjectWorktree(project, { ...options(), branch })).rejects.toThrow();
    }
    await expect(createProjectWorktree(project, { ...options(), base: "missing" })).rejects.toThrow("base origin/missing is unavailable");
  });

  describe("with change requests open on GitHub", () => {
    const github = "git@github.com:example/fixture.git";
    const request = (headRefName: string, baseRefName: string, extra: object = {}) => ({ url: `https://example.test/${headRefName}`, headRefName, baseRefName, isDraft: false, isCrossRepository: false, author: { is_bot: false }, ...extra });
    // Reports a GitHub origin and answers `gh pr list`; every other command runs for real.
    const withOpen = (open: object[] | undefined): CommandRunner => async (command, args) => {
      if (command === "gh") return open ? { code: 0, stdout: JSON.stringify(open), stderr: "" } : { code: 1, stdout: "", stderr: "no network" };
      if (args.includes("get-url")) return { code: 0, stdout: `${github}\n`, stderr: "" };
      return run(command, args);
    };

    it("starts a new branch from the top of the open stack, even when the clone never fetched it", async () => {
      await git("-C", project.path, "update-ref", "-d", "refs/remotes/origin/feature/base");
      const open = [request("feature/existing", "main"), request("feature/base", "feature/existing")];
      const result = await createProjectWorktree(project, { ...options(), run: withOpen(open) });
      expect(result.base).toBe("origin/feature/base");
      expect(await git("-C", result.path, "rev-parse", "HEAD")).toBe(await git("-C", seed, "rev-parse", "feature/base"));
      await expect(createProjectWorktree(project, { ...options(), run: withOpen(undefined) })).resolves.toMatchObject({ action: "existing", base: "origin/feature/base" });
    });

    it("starts from the default branch when nothing is open", async () => {
      expect((await createProjectWorktree(project, { ...options(), run: withOpen([]) })).base).toBe("origin/main");
    });

    it("stops on two tips or an unreadable list instead of guessing", async () => {
      const open = [request("feature/existing", "main"), request("feature/base", "main")];
      await expect(createProjectWorktree(project, { ...options(), run: withOpen(open) })).rejects.toThrow(/feature\/existing .*feature\/base .*--base/);
      await expect(createProjectWorktree(project, { ...options(), run: withOpen(undefined) })).rejects.toThrow("cannot list change requests");
    });

    it("refuses the default branch by name while a stack is open", async () => {
      await expect(createProjectWorktree(project, { ...options(), base: "main", run: withOpen([request("feature/base", "main")]) })).rejects.toThrow('--parallel "<reason>" instead of --base main');
    });

    it("stops when the tip cannot be fetched instead of using a cached copy", async () => {
      const real = withOpen([request("feature/base", "main")]);
      const offline: CommandRunner = async (command, args) => args.includes("fetch") ? { code: 128, stdout: "", stderr: "offline" } : real(command, args);
      await expect(createProjectWorktree(project, { ...options(), run: offline })).rejects.toThrow("base origin/feature/base is unavailable on origin: offline");
    });

    it("replaces a recorded base that merged and was deleted", async () => {
      const open = [request("feature/base", "main")];
      const { branch } = await createProjectWorktree(project, { ...options(), run: withOpen(open) });
      await git("-C", seed, "push", "origin", "--delete", "feature/base");
      const reuse = { ...options(), refresh: true, run: withOpen([request(branch, "main"), request("above", branch), request("unrelated", "main")]) };
      await expect(createProjectWorktree(project, reuse)).rejects.toThrow("pass --base with the branch it merged into");
      await expect(createProjectWorktree(project, { ...reuse, base: "main" })).resolves.toMatchObject({ action: "existing", base: "origin/main" });
    });

    it("starts a fix from the default branch, records why, and keeps later work off it", async () => {
      const stack = [request("feature/base", "main")];
      const fix = await createProjectWorktree(project, { ...options(), parallel: "sign-in is broken on main", run: withOpen(stack) });
      expect(fix.base).toBe("origin/main");
      expect(await git("-C", project.path, "config", "--get", `branch.${fix.branch}.harness-parallel`)).toBe("sign-in is broken on main");
      const next = await createProjectWorktree(project, { ...options(), issueKey: "14", run: withOpen([...stack, request(fix.branch, "main")]) });
      expect(next.base).toBe("origin/feature/base");
    });
  });

  it("passes branch and base options through the CLI", async () => {
    await writeFile(join(root, "projects.yml"), `defaults:\n  default_branch: main\n  setup_script: scripts/setup.sh\n  issue_tracker:\n    type: github\n    repository: example/fixture\n  quality:\n    lint:\n      command: node\n      args: [--version]\n    format:\n      command: node\n      args: [--version]\n  verification:\n    - command: node\n      args: [--eval, "process.exit(13)"]\n  workflows:\n    - command: node\n      args: [--eval, "process.exit(14)"]\nprojects:\n  example-project:\n    remote: ${join(root, "origin.git")}\n    env_files:\n      - source: .env\n        destination: .env.local\n        variables: [FIXTURE_ID]\n`);
    await writeFile(join(project.path, ".git/info/exclude"), ".env\n.env.local\n");
    await writeFile(join(project.path, ".env"), "FIXTURE_ID=fixture-value\nOTHER=unused\n");
    const bin = join(root, "bin");
    await mkdir(bin);
    await writeFile(join(bin, "gh"), fakeGhScript({ number: 13, title: "CLI tracking", labels: [{ name: "enhancement" }, { name: "ready-for-agent" }], body: "Scenario: s\nGiven a\nWhen b\nThen c" }, join(root, "gh-state.json")), { mode: 0o755 });
    const { stdout } = await exec(process.execPath, ["--import", createRequire(import.meta.url).resolve("tsx"), resolve("scripts/create-worktree.ts"), "--branch", "feature/existing", "--base", "feature/base", "example-project", "13", "CLI tracking"], { cwd: root, env: { ...env, HARNESS_WORKTREE_ROOT: root + "-worktrees", PATH: `${bin}:${process.env.PATH}` } });
    expect(stdout).toContain("example-project env file .env.local: copied");
    expect(stdout).toContain("Issue example/fixture#13 claimed until");
    expect(JSON.parse(await readFile(join(root, "gh-state.json"), "utf8"))).toMatchObject({ comments: [{ body: expect.stringContaining("branch `feature/existing`") }] });
    expect(stdout).not.toContain("fixture-value");
    expect(await readFile(join(root + "-worktrees", "example-project", "13-cli-tracking", ".env.local"), "utf8")).toBe("FIXTURE_ID='fixture-value'\n");
    expect(await readFile(join(root, "docs/.scratch/setup/13-cli-tracking/example-project-bootstrap.state.json"), "utf8")).toContain('"status":"complete"');
    expect(await readFile(join(root, "docs/.scratch/setup/feature/existing/example-project-worktree.state.json"), "utf8")).toContain('"status":"complete"');
    await expect(readFile(join(root, "docs/.scratch/setup/feature/existing/session.events.jsonl"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readWorktreeBase(project.path, "feature/existing", run)).toBe("origin/feature/base");
    expect(await git("-C", join(root + "-worktrees", "example-project", "13-cli-tracking"), "rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/feature/existing");
  });
});
