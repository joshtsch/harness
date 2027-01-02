import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { ProjectDefinition, WorkflowCommand } from "./project-config.js";

const executeFile = promisify(execFile);

// The queue is two sets of refs in the project's clone, shared by all its worktrees: one ref per
// branch, so a newer push replaces an older one and Git validates every name.
// shortcut: queued `a` blocks queueing `a/b` (and the reverse) until the processor clears it; encode names if that bites.
const queuedRefs = "refs/harness-previews/queued/";
/** Branches a deploy was attempted for, so each gets removed once it leaves the remote. */
const deployedRefs = "refs/harness-previews/deployed/";

const hookMarker = "# harness-preview-hook";
/** How long the processor waits for the remote to receive a queued commit; a rejected push never arrives. */
const waitLimitMs = 10 * 60_000;

// Git and the install command get only these, so a deploy key in the processor's environment cannot reach them.
const keylessVariables = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TERM", "SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "PNPM_HOME", "COREPACK_HOME"];
function keylessEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(keylessVariables.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
}

async function git(clone: string, ...args: string[]): Promise<string> {
  const { stdout } = await executeFile("git", ["-C", clone, "-c", "core.hooksPath=/dev/null", ...args], {
    env: { ...keylessEnvironment(), GIT_TERMINAL_PROMPT: "0" },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

function hookScript(defaultBranch: string): string {
  return `#!/bin/sh
${hookMarker}: queues pushed branches for preview deploys and never stops a push.
# Installed by \`pnpm preview:install\` in the harness. The project's own hook, if any, is pre-push.project.
default_branch='${defaultBranch.replaceAll("'", `'\\''`)}'
pushed=$(cat; echo x)
pushed=\${pushed%x}
project_hook="$(dirname "$0")/pre-push.project"
if [ -x "$project_hook" ]; then
  printf '%s' "$pushed" | "$project_hook" "$@" || exit $?
fi
printf '%s' "$pushed" | while read -r _ sha ref _; do
  case $ref in
    "refs/heads/$default_branch") continue ;;
    refs/heads/*) branch=\${ref#refs/heads/} ;;
    *) continue ;;
  esac
  case $sha in *[!0]*) ;; *) continue ;; esac # all zeros: the push deletes the branch
  git update-ref "${queuedRefs}$branch" "$sha" || echo "harness: no preview queued for $branch" >&2
done
exit 0
`;
}

async function readOptional(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
}

async function hookLocation(clone: string): Promise<{ hooksPath?: string; file: string }> {
  const { stdout } = await executeFile("git", ["-C", clone, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const hooksPath = await executeFile("git", ["-C", clone, "config", "--get", "core.hooksPath"]).then((result) => result.stdout.trim(), (error: { code?: unknown }) => {
    if (error.code === 1) return undefined; // not set
    throw error;
  });
  return { ...(hooksPath === undefined ? {} : { hooksPath }), file: join(stdout.trim(), "hooks", "pre-push") };
}

/** False when Git would not run the hook, such as after a project's own installer replaced it. */
export async function previewHookInstalled(clone: string): Promise<boolean> {
  const { hooksPath, file } = await hookLocation(clone);
  return hooksPath === undefined && ((await readOptional(file)) ?? "").includes(hookMarker);
}

/** Installs the queueing pre-push hook for every worktree of the clone; an existing hook runs first and can still stop a push. */
export async function installPreviewHook(clone: string, defaultBranch: string): Promise<string> {
  const { hooksPath, file } = await hookLocation(clone);
  // shortcut: a custom hooks path is left alone, since it is often tracked and a branch could change it; use Git's config-based hooks once the host's Git has them.
  if (hooksPath !== undefined) throw new Error(`Nothing installed: core.hooksPath is set to ${hooksPath}, so Git ignores the shared hooks folder.`);
  const existing = await readOptional(file);
  const keep = existing !== undefined && !existing.includes(hookMarker);
  const saved = `${file}.project`;
  if (keep) {
    const previous = await readOptional(saved);
    if (previous !== undefined && previous !== existing) throw new Error(`Nothing installed: ${file} and ${saved} are different project hooks. Delete the outdated one, then rerun.`);
  }
  await mkdir(dirname(file), { recursive: true });
  const next = `${file}.harness-new`;
  await writeFile(next, hookScript(defaultBranch));
  await chmod(next, 0o755);
  if (keep) await rename(file, saved);
  await rename(next, file);
  return file;
}

async function readRefs(clone: string, prefix: string): Promise<Map<string, string>> {
  const output = await git(clone, "for-each-ref", "--format=%(objectname) %(refname)", prefix);
  return new Map(output.split("\n").filter(Boolean).map((line) => [line.slice(line.indexOf(" ") + 1 + prefix.length), line.slice(0, line.indexOf(" "))]));
}

async function readRemoteBranches(clone: string, remote: string): Promise<Map<string, string>> {
  const output = await git(clone, "ls-remote", "--heads", "--", remote);
  return new Map(output.split("\n").filter(Boolean).map((line) => {
    const [sha, ref] = line.split("\t") as [string, string];
    return [ref.slice("refs/heads/".length), sha];
  }));
}

/** Runs without a shell, echoes stdout, and returns it, or undefined when the command failed. */
function run({ command, args }: WorkflowCommand, extra: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args, ...extra], { cwd, env, stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    child.on("error", (error) => {
      console.error(`${command}: ${error.message}`);
      resolve(undefined);
    });
    child.on("close", (code) => resolve(code === 0 ? stdout : undefined));
  });
}

function previewAddress(stdout: string): string | undefined {
  const last = stdout.trim().split("\n").at(-1)?.trim() ?? "";
  return /^https?:\/\/\S+$/.test(last) && URL.canParse(last) ? last : undefined;
}

export type PreviewProject = Pick<ProjectDefinition, "name" | "remote" | "defaultBranch"> & { preview: NonNullable<ProjectDefinition["preview"]> };

export interface PreviewProcessorOptions {
  clone: string;
  dryRun?: boolean;
  log?: (message: string) => void;
  now?: () => number;
}

/** Returns a function that makes one pass over the queue and resolves to false when something failed. */
export function createPreviewProcessor(project: PreviewProject, { clone, dryRun = false, log = console.log, now = Date.now }: PreviewProcessorOptions): () => Promise<boolean> {
  // Failed work stays queued but is not repeated until the processor restarts or a new commit arrives.
  const failed = new Set<string>();
  const waitingSince = new Map<string, number>();
  const { preview, defaultBranch, remote } = project;
  // Passing the old value keeps a ref that a newer push replaced in the meantime.
  const drop = (prefix: string, branch: string, sha: string) => git(clone, "update-ref", "-d", `${prefix}${branch}`, sha).catch(() => undefined);

  // shortcut: nothing stops two processors for one project from deploying the same commit; add a lock if that happens.
  return async () => {
    const queued = await readRefs(clone, queuedRefs);
    const deployed = await readRefs(clone, deployedRefs);
    if (queued.size + deployed.size === 0) {
      if (dryRun) log("Nothing queued.");
      return true;
    }
    const branches = await readRemoteBranches(clone, remote);
    const defaultSha = branches.get(defaultBranch);
    // Without this, a remote that answers with no branches would remove every preview.
    if (!defaultSha) throw new Error(`the remote has no ${defaultBranch} branch`);

    const removals = [...deployed].filter(([branch, sha]) => !branch.startsWith("-") && !branches.has(branch) && !failed.has(`remove ${branch} ${sha}`));
    const deploys: Array<[string, string]> = [];
    for (const [branch, sha] of queued) {
      // Anyone who can write to the clone can queue a ref, so check what the hook would have checked.
      if (branch === defaultBranch || branch.startsWith("-")) {
        log(`Refused ${branch}: ${branch === defaultBranch ? "the default branch gets no preview" : "a name starting with - would read as an option"}.`);
        if (!dryRun) await drop(queuedRefs, branch, sha);
      } else if (branches.get(branch) === sha) {
        if (!failed.has(`deploy ${branch} ${sha}`)) deploys.push([branch, sha]);
      } else {
        const key = `${branch} ${sha}`;
        if (!waitingSince.has(key)) {
          waitingSince.set(key, now());
          log(`Waiting for the remote to have ${branch} at ${sha}.`);
        } else if (!dryRun && now() - waitingSince.get(key)! > waitLimitMs) {
          log(`Dropped ${branch} at ${sha}: the remote never received it.`);
          waitingSince.delete(key);
          await drop(queuedRefs, branch, sha);
        }
      }
    }
    if (dryRun) {
      const show = ({ command, args }: WorkflowCommand, extra: string[]) => log(`Would run: ${JSON.stringify([command, ...args, ...extra])}`);
      for (const [branch] of removals) show(preview.remove, [branch]);
      for (const entry of deploys) show(preview.deploy, entry);
      return true;
    }
    if (removals.length + deploys.length === 0) return true;

    let ok = true;
    const fail = (action: "deploy" | "remove", branch: string, sha: string, reason: string) => {
      ok = false;
      failed.add(`${action} ${branch} ${sha}`);
      log(`Could not ${action} the preview for ${branch} at ${sha}: ${reason}. Restart the processor to retry.`);
    };
    const temporary = await mkdtemp(join(tmpdir(), "harness-preview-"));
    const checkout = join(temporary, project.name);
    try {
      await git(clone, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", remote, `refs/heads/${defaultBranch}`);
      await git(clone, "worktree", "add", "--quiet", "--detach", checkout, defaultSha);
      if (preview.install && (await run(preview.install, [], checkout, keylessEnvironment())) === undefined) {
        for (const [branch, sha] of removals) fail("remove", branch, sha, "the install command failed");
        for (const [branch, sha] of deploys) fail("deploy", branch, sha, "the install command failed");
        return ok;
      }
      for (const [branch, sha] of removals) {
        if ((await run(preview.remove, [branch], checkout, process.env)) === undefined) {
          fail("remove", branch, sha, "the remove command failed");
          continue;
        }
        await drop(deployedRefs, branch, sha);
        log(`Removed the preview for ${branch}.`);
      }
      for (const [branch, sha] of deploys) {
        // Recorded first: a deploy that fails halfway can still leave something to remove.
        if ((await git(clone, "update-ref", `${deployedRefs}${branch}`, sha).catch(() => undefined)) === undefined) {
          fail("deploy", branch, sha, "its cleanup record could not be written");
          continue;
        }
        const stdout = await run(preview.deploy, [branch, sha], checkout, process.env);
        const address = stdout === undefined ? undefined : previewAddress(stdout);
        if (!address) {
          fail("deploy", branch, sha, stdout === undefined ? "the deploy command failed" : "the last line of its output is not an http(s) address");
          continue;
        }
        await drop(queuedRefs, branch, sha);
        log(`Preview for ${branch} at ${sha}: ${address}`);
      }
      return ok;
    } finally {
      await git(clone, "worktree", "remove", "--force", checkout).catch(() => undefined);
      await rm(temporary, { recursive: true, force: true });
      await git(clone, "worktree", "prune").catch(() => undefined);
    }
  };
}
