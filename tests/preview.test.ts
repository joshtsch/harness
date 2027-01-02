import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPreviewProcessor, installPreviewHook, previewHookInstalled, type PreviewProject } from "../src/preview.js";
import { loadProjectsConfig } from "../src/project-config.js";

const exec = promisify(execFile);

// Each test runs many Git processes, which are slow on a busy host.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => vi.unstubAllEnvs());

// A bare remote, a clone with the hook's repository layout, a linked worktree, and fake commands that log to `calls`.
async function fixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "preview-")));
  const remote = join(dir, "origin.git");
  const clone = join(dir, "clone");
  const worktree = join(dir, "worktree");
  const calls = join(dir, "calls");
  const git = async (cwd: string, ...args: string[]) =>
    (await exec("git", ["-c", "user.name=t", "-c", "user.email=test", "-c", "commit.gpgsign=false", "-C", cwd, ...args])).stdout.trim();
  await exec("git", ["init", "-q", "--bare", "-b", "main", remote]);
  await exec("git", ["clone", "-q", remote, clone]);
  // The deploy script is a tracked file, so a test can tell whose copy ran.
  await writeFile(join(clone, "deploy.sh"), `printf '%s\\n' "deploy main key=$DEPLOY_KEY" "$@" >> '${calls}'\n[ -e '${dir}/broken' ] && exit 1\necho building\necho https://preview.example.test/app\n`);
  await git(clone, "add", ".");
  await git(clone, "commit", "-q", "-m", "one");
  await git(clone, "push", "-q", "origin", "main");
  await git(clone, "worktree", "add", "-q", "-b", "feature/a", worktree);
  const shell = (script: string) => ({ command: "sh", args: ["-c", script, "sh"], required: true });
  const project: PreviewProject = {
    name: "fixture",
    remote,
    defaultBranch: "main",
    preview: {
      install: shell(`echo "install key=$DEPLOY_KEY" >> '${calls}'`),
      deploy: { command: "sh", args: ["deploy.sh"], required: true },
      remove: shell(`printf '%s\\n' remove "$@" >> '${calls}'`),
    },
  };
  const logs: string[] = [];
  // Steps until idle, as the command does; false when any step failed.
  const processor = (options: { dryRun?: boolean; now?: () => number } = {}) => {
    const step = createPreviewProcessor(project, { clone, log: (message) => logs.push(message), ...options });
    return async () => {
      for (let ok = true; ; ) {
        const result = await step();
        if (result === "idle") return ok;
        if (result === "failed") ok = false;
      }
    };
  };
  const commit = async (message: string) => {
    await git(worktree, "commit", "-q", "--allow-empty", "-m", message);
    return git(worktree, "rev-parse", "HEAD");
  };
  const refs = (kind: "queued" | "deployed") => git(clone, "for-each-ref", `--format=%(refname:lstrip=${kind === "queued" ? 4 : 3}) %(objectname)`, `refs/harness-previews/${kind}`);
  const queue = (branch: string, sha: string) => git(clone, "update-ref", `refs/harness-previews/queued/${sha}/${branch}`, sha);
  const readCalls = async () => (existsSync(calls) ? (await readFile(calls, "utf8")).trim().split("\n") : []);
  return { dir, remote, clone, worktree, git, project, logs, processor, commit, refs, queue, readCalls };
}

describe("preview push hook", () => {
  it("queues each pushed commit from any worktree", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    expect(await previewHookInstalled(f.clone)).toBe(true);
    const first = await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    const second = await f.commit("second");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    expect((await f.refs("queued")).split("\n").sort()).toEqual([`feature/a ${first}`, `feature/a ${second}`].sort());
  });

  it("skips the default branch, tags and branch deletions", async () => {
    const f = await fixture();
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    await installPreviewHook(f.clone, "main");
    await f.git(f.clone, "commit", "-q", "--allow-empty", "-m", "two");
    await f.git(f.clone, "tag", "v1");
    await f.git(f.clone, "push", "-q", "origin", "main", "v1");
    await f.git(f.clone, "push", "-q", "origin", "--delete", "feature/a");
    expect(await f.refs("queued")).toBe("");
  });

  it("lets the push through when queueing fails", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    const sha = await f.commit("first");
    // A file where Git needs a folder makes the queue impossible to write.
    await writeFile(join(f.clone, ".git/refs/harness-previews"), "");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    expect(await f.git(f.remote, "rev-parse", "feature/a")).toBe(sha);
  });

  it("keeps the project's hook, its input and its say over the push", async () => {
    const f = await fixture();
    const hook = join(f.clone, ".git/hooks/pre-push");
    await writeFile(hook, `#!/bin/sh\necho "$1 $(cat)" > '${f.dir}/seen'\n[ ! -e '${f.dir}/refuse' ]\n`);
    await chmod(hook, 0o755);
    await installPreviewHook(f.clone, "main");
    await installPreviewHook(f.clone, "main"); // a second install must not wrap the hook in itself
    const sha = await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    expect(await readFile(join(f.dir, "seen"), "utf8")).toMatch(new RegExp(`^origin refs/heads/feature/a ${sha} refs/heads/feature/a 0+\n$`));
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);

    await writeFile(join(f.dir, "refuse"), "");
    await f.commit("second");
    await expect(f.git(f.worktree, "push", "-q", "origin", "feature/a")).rejects.toThrow();
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);
  });

  it("does not loop when a project hook chains to an older copy of this one", async () => {
    const f = await fixture();
    const hook = join(f.clone, ".git/hooks/pre-push");
    await installPreviewHook(f.clone, "main");
    // An installer moves our hook aside and chains to it, then the owner reinstalls ours on top.
    await exec("mv", [hook, `${hook}.legacy`]);
    await writeFile(hook, `#!/bin/sh\necho call >> '${f.dir}/chain'\n[ "$(wc -l < '${f.dir}/chain')" -lt 5 ] || exit 1\nexec "$(dirname "$0")/pre-push.legacy" "$@"\n`, { mode: 0o755 });
    await installPreviewHook(f.clone, "main");
    const sha = await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    expect(await readFile(join(f.dir, "chain"), "utf8")).toBe("call\n");
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);
  });

  it("notices when a project installer replaced the hook, and refuses to lose either project hook", async () => {
    const f = await fixture();
    const hook = join(f.clone, ".git/hooks/pre-push");
    await writeFile(hook, "#!/bin/sh\nexit 0\n");
    await installPreviewHook(f.clone, "main");
    await writeFile(hook, "#!/bin/sh\n# newer\nexit 0\n");
    expect(await previewHookInstalled(f.clone)).toBe(false);
    await expect(installPreviewHook(f.clone, "main")).rejects.toThrow("different project hooks");
    expect(await readFile(hook, "utf8")).toContain("# newer");
  });

  it("leaves a project with core.hooksPath untouched", async () => {
    const f = await fixture();
    await f.git(f.clone, "config", "core.hooksPath", ".githooks");
    await expect(installPreviewHook(f.clone, "main")).rejects.toThrow("core.hooksPath is set to .githooks");
    expect(existsSync(join(f.clone, ".git/hooks/pre-push"))).toBe(false);
    expect(await f.git(f.clone, "config", "core.hooksPath")).toBe(".githooks");
  });
});

describe("preview processor", () => {
  it("deploys a pushed commit with the default branch's command and keeps the key from install", async () => {
    vi.stubEnv("DEPLOY_KEY", "test-value");
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    await writeFile(join(f.worktree, "deploy.sh"), "echo hijacked; exit 1\n");
    await f.git(f.worktree, "commit", "-q", "-am", "change deploy");
    const sha = await f.git(f.worktree, "rev-parse", "HEAD");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    const pass = f.processor();
    expect(await pass()).toBe(true);
    expect(await f.readCalls()).toEqual(["install key=", "deploy main key=test-value", "feature/a", sha]);
    expect(f.logs).toEqual([`Preview for feature/a at ${sha}: https://preview.example.test/app`]);
    expect(await f.refs("queued")).toBe("");
    expect(await pass()).toBe(true);
    expect(await f.readCalls()).toHaveLength(4);
    expect((await f.git(f.clone, "worktree", "list")).split("\n")).toHaveLength(2);
  });

  it("passes a hostile branch name as one argument and refuses one that reads as an option", async () => {
    const f = await fixture();
    const branch = "x;touch${IFS}pwned;$(id)'\"";
    await f.git(f.clone, "push", "-q", "origin", `HEAD:refs/heads/${branch}`, "HEAD:refs/heads/--prod");
    const sha = await f.git(f.clone, "rev-parse", "HEAD");
    await f.queue(branch, sha);
    await f.queue("--prod", sha);
    await f.queue("main", sha);
    expect(await f.processor()()).toBe(true);
    expect((await f.readCalls()).slice(1)).toEqual(["deploy main key=", branch, sha]);
    expect(await f.refs("queued")).toBe("");
  });

  it("deploys only the newest pushed commit, and an older one when the remote refused the newer push", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    const second = await f.commit("second");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    await writeFile(join(f.remote, "hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await f.commit("third");
    await expect(f.git(f.worktree, "push", "-q", "origin", "feature/a")).rejects.toThrow();
    expect(await f.processor()()).toBe(true);
    expect((await f.readCalls()).slice(1)).toEqual(["deploy main key=", "feature/a", second]);
  });

  it("starts each deploy from the default branch as it is then", async () => {
    const f = await fixture();
    const sha = await f.git(f.clone, "rev-parse", "HEAD");
    await f.git(f.clone, "push", "-q", "origin", "HEAD:refs/heads/a", "HEAD:refs/heads/b");
    await f.queue("a", sha);
    await f.queue("b", sha);
    // The first deploy moves the remote's default branch, as a merge during a long deploy would.
    f.project.preview.deploy = { command: "sh", args: ["-c", `git rev-parse HEAD >> '${f.dir}/heads'; git -C '${f.dir}/merge' push -q origin HEAD:main; echo https://preview.example.test`, "sh"], required: true };
    await exec("git", ["clone", "-q", f.remote, join(f.dir, "merge")]);
    await f.git(join(f.dir, "merge"), "commit", "-q", "--allow-empty", "-m", "merged meanwhile");
    expect(await f.processor()()).toBe(true);
    expect((await readFile(join(f.dir, "heads"), "utf8")).trim().split("\n")).toEqual([sha, await f.git(join(f.dir, "merge"), "rev-parse", "HEAD")]);
  });

  it("starts over when the default branch moves during the install", async () => {
    const f = await fixture();
    const sha = await f.git(f.clone, "rev-parse", "HEAD");
    await f.git(f.clone, "push", "-q", "origin", "HEAD:refs/heads/a");
    await f.queue("a", sha);
    const merge = join(f.dir, "merge");
    await exec("git", ["clone", "-q", f.remote, merge]);
    await f.git(merge, "commit", "-q", "--allow-empty", "-m", "merged meanwhile");
    f.project.preview.install = { command: "git", args: ["-C", merge, "push", "-q", "origin", "HEAD:main"], required: true };
    f.project.preview.deploy = { command: "sh", args: ["-c", `git rev-parse HEAD >> '${f.dir}/heads'; echo https://preview.example.test`, "sh"], required: true };
    expect(await f.processor()()).toBe(true);
    expect(await readFile(join(f.dir, "heads"), "utf8")).toBe(`${await f.git(merge, "rev-parse", "HEAD")}\n`);
  });

  it("waits for the remote to have the commit, then drops one that never arrives", async () => {
    const f = await fixture();
    const sha = await f.commit("unpushed");
    await f.queue("feature/a", sha);
    let now = 0;
    const pass = f.processor({ now: () => now });
    await pass();
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);
    now = 11 * 60_000;
    await pass();
    expect(await f.refs("queued")).toBe("");
    expect(await f.readCalls()).toEqual([]);
  });

  it("keeps a failed deploy queued without repeating it, and a restart retries", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    const sha = await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    await writeFile(join(f.dir, "broken"), "");
    const pass = f.processor();
    expect(await pass()).toBe(false);
    expect(await pass()).toBe(true);
    expect((await f.readCalls()).filter((line) => line.startsWith("deploy"))).toHaveLength(1);
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);
    expect(await f.refs("deployed")).toBe(`feature/a ${sha}`);
    await exec("rm", [join(f.dir, "broken")]);
    expect(await f.processor()()).toBe(true);
    expect(await f.refs("queued")).toBe("");
  });

  it("removes the preview once the branch leaves the remote", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    const pass = f.processor();
    await pass();
    await f.git(f.worktree, "push", "-q", "origin", "--delete", "feature/a");
    expect(await pass()).toBe(true);
    expect((await f.readCalls()).slice(-2)).toEqual(["remove", "feature/a"]);
    expect(await f.refs("deployed")).toBe("");
  });

  it("does not repeat finished work when its ref cannot be cleared", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    // Git needs this lock to delete a ref, but not to create one.
    const lock = join(f.clone, ".git/packed-refs.lock");
    await writeFile(lock, "");
    const deploy = f.processor();
    expect(await deploy()).toBe(false);
    expect(await deploy()).toBe(true);
    expect((await f.readCalls()).filter((line) => line.startsWith("deploy"))).toHaveLength(1);
    expect(f.logs.at(-1)).toContain("Could not clear refs/harness-previews/queued/");

    await exec("rm", [lock]);
    await f.git(f.worktree, "push", "-q", "origin", "--delete", "feature/a");
    await writeFile(lock, "");
    const remove = f.processor();
    expect(await remove()).toBe(false);
    expect(await remove()).toBe(true);
    expect((await f.readCalls()).filter((line) => line === "remove")).toHaveLength(1);
  });

  it("clears a queue entry whose name does not match its commit", async () => {
    const f = await fixture();
    const sha = await f.git(f.clone, "rev-parse", "HEAD");
    await f.git(f.clone, "push", "-q", "origin", "HEAD:refs/heads/a");
    await f.git(f.clone, "update-ref", "refs/harness-previews/queued/0123/a", sha);
    expect(await f.processor()()).toBe(true);
    expect(await f.refs("queued")).toBe("");
  });

  it("removes nothing when the remote cannot be read or shows no default branch", async () => {
    const f = await fixture();
    await f.git(f.clone, "update-ref", "refs/harness-previews/deployed/gone", "main");
    f.project.remote = join(f.dir, "missing.git");
    await expect(f.processor()()).rejects.toThrow();
    await exec("git", ["init", "-q", "--bare", f.project.remote]);
    await expect(f.processor()()).rejects.toThrow("no main branch");
    expect(await f.readCalls()).toEqual([]);
    expect(await f.refs("deployed")).toContain("gone");
  });

  it("prints the commands in a dry run and changes nothing", async () => {
    const f = await fixture();
    await installPreviewHook(f.clone, "main");
    const sha = await f.commit("first");
    await f.git(f.worktree, "push", "-q", "origin", "feature/a");
    expect(await f.processor({ dryRun: true })()).toBe(true);
    expect(f.logs).toEqual([`Would run: ["sh","deploy.sh","feature/a","${sha}"]`]);
    expect(await f.readCalls()).toEqual([]);
    expect(await f.refs("queued")).toBe(`feature/a ${sha}`);
  });
});

describe("preview configuration and command", () => {
  async function root(preview: string) {
    const dir = await mkdtemp(join(tmpdir(), "preview-config-"));
    await writeFile(join(dir, "projects.yml"), `projects:\n  app:\n    remote: example\n    default_branch: main\n    setup_script: setup.sh\n    issue_tracker: { type: github }\n    preview: ${preview}\n`);
    return dir;
  }
  const command = "{ command: pnpm, args: [x] }";

  it("loads deploy, remove and an optional install", async () => {
    const dir = await root(`{ deploy: ${command}, remove: ${command} }`);
    const expected = { command: "pnpm", args: ["x"], required: true };
    expect((await loadProjectsConfig(join(dir, "projects.yml"))).app!.preview).toEqual({ deploy: expected, remove: expected });
  });

  it.each([
    [`{ deploy: ${command} }`, "preview.remove"],
    [`{ remove: ${command} }`, "preview.deploy"],
    [`{ deploy: pnpm deploy, remove: ${command} }`, "preview.deploy"],
    [`{ deploy: ${command}, remove: ${command}, key: abc }`, "preview.key is not supported"],
  ])("rejects %s", async (preview, message) => {
    const dir = await root(preview);
    await expect(loadProjectsConfig(join(dir, "projects.yml"))).rejects.toThrow(message);
  });

  it("starts the processor only from a terminal", async () => {
    const dir = await root(`{ deploy: ${command}, remove: ${command} }`);
    await exec("git", ["init", "-q", join(dir, "projects/app")]);
    const tsx = createRequire(import.meta.url).resolve("tsx");
    const run = (...args: string[]) => spawnSync(process.execPath, ["--import", tsx, resolve("scripts/project-preview.ts"), ...args], { cwd: dir, input: "", encoding: "utf8" });
    const refused = run("process", "app", "--once");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("owner's own terminal");
    const dry = run("process", "app", "--dry-run");
    expect(dry.status).toBe(0);
    expect(dry.stderr).toContain("hook is not active");
    expect(dry.stdout).toContain("Nothing queued.");
  });
});
