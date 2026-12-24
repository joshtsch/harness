import { mkdir, realpath as defaultRealpath, stat as defaultStat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describeTips, parallelKey, readProjectTips, stackGuidance } from "../change-request-stack.js";
import { resolveWorktreeRoot } from "./worktree-root.js";

export interface WorktreeProject {
  name: string;
  path: string;
  defaultBranch: string;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (command: string, args: string[]) => Promise<CommandResult>;

interface WorktreeOptions {
  harnessRoot: string;
  worktreesDirectory: string;
  issueKey: string;
  ticketTitle: string;
  attempt?: number;
  branch?: string;
  base?: string;
  /** Why this branch starts from the default branch instead of the open stack. */
  parallel?: string;
  refresh?: boolean;
  onRefresh?: () => Promise<void>;
  run: CommandRunner;
  stat?: (path: string) => Promise<unknown>;
  mkdir?: (path: string, options: { recursive: true }) => Promise<unknown>;
  realpath?: (path: string) => Promise<string>;
}

export interface WorktreeResult {
  action: "created" | "existing";
  branch: string;
  name: string;
  path: string;
  base: string;
}

function slug(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "work";
}

export function worktreeName(issueKey: string, ticketTitle: string, attempt?: number): string {
  const base = `${slug(issueKey)}-${slug(ticketTitle)}`.slice(0, 72).replace(/-+$/g, "");
  return attempt && attempt > 1 ? `${base}-attempt-${attempt}` : base;
}

async function verifyDefaultBranch(project: WorktreeProject, run: CommandRunner, refresh = false, onRefresh?: () => Promise<void>): Promise<void> {
  const prefix = ["-C", project.path];
  if (refresh) {
    await onRefresh?.();
    const fetch = await run("git", [...prefix, "fetch", "--prune", "origin"]);
    if (fetch.code !== 0) throw new Error(`failed to fetch ${project.defaultBranch}: ${fetch.stderr || fetch.stdout}`);
  }

  const current = await run("git", [...prefix, "symbolic-ref", "--short", "HEAD"]);
  if (current.code !== 0 || current.stdout.trim() !== project.defaultBranch) {
    throw new Error(`default branch ${project.defaultBranch} is not checked out`);
  }

  const status = await run("git", [...prefix, "status", "--porcelain", "--untracked-files=all"]);
  if (status.code !== 0 || status.stdout.trim() !== "") {
    throw new Error(`default branch ${project.defaultBranch} is not clean`);
  }

  const local = await run("git", [...prefix, "rev-parse", project.defaultBranch]);
  const remote = await run("git", [...prefix, "rev-parse", `origin/${project.defaultBranch}`]);
  if (remote.code !== 0) {
    throw new Error(`remote ref origin/${project.defaultBranch} is unavailable; refresh project clone first`);
  }
  if (local.code !== 0 || local.stdout.trim() !== remote.stdout.trim()) {
    throw new Error(`default branch ${project.defaultBranch} is not up to date with origin; refresh project clone first`);
  }
}

async function hasRef(projectPath: string, ref: string, run: CommandRunner): Promise<boolean> {
  const result = await run("git", ["-C", projectPath, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (result.code === 0) return true;
  if (result.code === 1) return false;
  throw new Error(`failed to inspect ref ${ref}: ${result.stderr || result.stdout}`);
}

async function recordedWorktreeBase(projectPath: string, branch: string, run: CommandRunner): Promise<string | undefined> {
  const result = await run("git", ["-C", projectPath, "config", "--get", `branch.${branch}.harness-base`]);
  if (result.code === 1) return undefined;
  if (result.code !== 0 || !result.stdout.trim().startsWith("origin/")) throw new Error(`invalid or unreadable recorded base for ${branch}`);
  const base = result.stdout.trim();
  const valid = await run("git", ["check-ref-format", "--branch", base.slice("origin/".length)]);
  if (valid.code !== 0) throw new Error(`invalid recorded base for ${branch}`);
  return base;
}

export async function readWorktreeBase(projectPath: string, branch: string, run: CommandRunner): Promise<string | undefined> {
  const base = await recordedWorktreeBase(projectPath, branch, run);
  if (base && !await hasRef(projectPath, `refs/remotes/${base}`, run)) throw new Error(`recorded base ${base} is unavailable on origin; do not fall back to the default branch. If it merged, pass --base with the branch it merged into`);
  return base;
}

export async function createProjectWorktree(project: WorktreeProject, options: WorktreeOptions): Promise<WorktreeResult> {
  const name = worktreeName(options.issueKey, options.ticketTitle, options.attempt);
  const directory = await resolveWorktreeRoot(options.harnessRoot, options.worktreesDirectory);
  const path = await resolveWorktreeRoot(options.harnessRoot, join(directory, project.name, name));
  const branch = options.branch ?? name;
  if (options.parallel && options.base) throw new Error("choose either a base or a parallel reason, not both");
  const requestedBase = options.parallel ? project.defaultBranch : options.base?.replace(/^origin\//, "");
  let baseBranch = requestedBase ?? project.defaultBranch;
  for (const value of [branch, baseBranch]) {
    const valid = await options.run("git", ["check-ref-format", "--branch", value]);
    if (valid.code !== 0 || value.startsWith("-") || value.includes("@{")) throw new Error(`invalid branch name: ${value}`);
  }
  if (branch === baseBranch) throw new Error("worktree branch must differ from its base");
  if (branch === project.defaultBranch) throw new Error("worktree branch must not be the default branch");
  await verifyDefaultBranch(project, options.run, options.refresh, options.onRefresh);
  // An explicit base may replace a recorded one that is gone from origin, such as a stack's bottom branch after it merged.
  const recorded = await recordedWorktreeBase(project.path, branch, options.run);
  const replaced = recorded !== undefined && requestedBase !== undefined && !await hasRef(project.path, `refs/remotes/${recorded}`, options.run);
  const recordedBase = replaced ? undefined : await readWorktreeBase(project.path, branch, options.run);
  if (recordedBase && requestedBase && recordedBase !== `origin/${baseBranch}`) throw new Error(`requested base conflicts with recorded base ${recordedBase}`);
  const localExists = await hasRef(project.path, `refs/heads/${branch}`, options.run);
  const remoteExists = await hasRef(project.path, `refs/remotes/origin/${branch}`, options.run);
  // A branch that already exists or replaces its base has its place; only a new one joins the open stack.
  const isNew = recorded === undefined && !localExists && !remoteExists;
  if (isNew && !options.parallel && baseBranch === project.defaultBranch) {
    const tips = await readProjectTips(project, branch, options.run);
    if (tips.length && requestedBase) {
      throw new Error(`other work awaits review: ${describeTips(tips)}. Pass --base <branch> to stack on it, or --parallel "<reason>" instead of --base ${requestedBase} for a fix that must land first; see ${stackGuidance}`);
    }
    if (tips.length > 1) {
      throw new Error(`more than one stack is open: ${describeTips(tips)}. Pass --base <branch> for the one this work builds on (the newest when none applies), or --parallel "<reason>" for a fix that must land first; see ${stackGuidance}`);
    }
    baseBranch = tips[0]?.branch ?? baseBranch;
  }
  if (!recordedBase && baseBranch !== project.defaultBranch) {
    // A clone may fetch only some branches, so fetch the base by name; a cached copy may be behind.
    const fetch = await options.run("git", ["-C", project.path, "fetch", "origin", `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`]);
    if (fetch.code !== 0) throw new Error(`base origin/${baseBranch} is unavailable on origin: ${fetch.stderr || fetch.stdout}`);
  }
  const base = recordedBase ?? `origin/${baseBranch}`;
  if (base === `origin/${branch}`) throw new Error("worktree branch must differ from its recorded base");
  if (!await hasRef(project.path, `refs/remotes/${base}`, options.run)) throw new Error(`base ${base} is unavailable on origin`);
  const discovery = await options.run("git", ["-C", project.path, "config", "harness.root", await defaultRealpath(options.harnessRoot)]);
  if (discovery.code !== 0) throw new Error("failed to record owning harness");
  const stat = options.stat ?? defaultStat;
  let exists = true;
  try {
    await stat(path);
  } catch (error: unknown) {
    if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
    exists = false;
  }

  if (exists) {
    const result = await options.run("git", ["-C", path, "rev-parse", "--show-toplevel"]);
    const current = await options.run("git", ["-C", path, "symbolic-ref", "--short", "HEAD"]);
    const source = await options.run("git", ["-C", project.path, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const common = await options.run("git", ["-C", path, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (result.code !== 0 || !result.stdout.trim() || current.code !== 0 || current.stdout.trim() !== branch || source.code !== 0 || !source.stdout.trim() || common.code !== 0 || !common.stdout.trim()) {
      throw new Error(`${path} already exists but is not the requested worktree for ${branch}`);
    }
    const realpath = options.realpath ?? defaultRealpath;
    if (await realpath(resolve(result.stdout.trim())) !== await realpath(path) || await realpath(source.stdout.trim()) !== await realpath(common.stdout.trim())) {
      throw new Error(`${path} already exists but is not the requested worktree for ${branch}`);
    }
  }
  if (remoteExists) {
    if (!localExists) {
      const track = await options.run("git", ["-C", project.path, "branch", "--track", branch, `origin/${branch}`]);
      if (track.code !== 0) throw new Error(`failed to track origin/${branch}: ${track.stderr || track.stdout}`);
    } else {
      const upstream = await options.run("git", ["-C", project.path, "for-each-ref", "--format=%(upstream)", `refs/heads/${branch}`]);
      if (upstream.code !== 0) throw new Error(`failed to inspect upstream for ${branch}`);
      if (upstream.stdout.trim() && upstream.stdout.trim() !== `refs/remotes/origin/${branch}`) throw new Error(`branch ${branch} tracks a different upstream`);
      if (!upstream.stdout.trim()) {
        const track = await options.run("git", ["-C", project.path, "branch", `--set-upstream-to=origin/${branch}`, branch]);
        if (track.code !== 0) throw new Error(`failed to track origin/${branch}: ${track.stderr || track.stdout}`);
      }
    }
  }
  if (!exists) {
    const parent = join(directory, project.name);
    await (options.mkdir ?? mkdir)(parent, { recursive: true });
    const args = localExists || remoteExists ? [path, branch] : ["--no-track", "-b", branch, path, base];
    const result = await options.run("git", ["-C", project.path, "worktree", "add", ...args]);
    if (result.code !== 0) throw new Error(`failed to create worktree ${name}: ${result.stderr || result.stdout}`);
  }
  const record = await options.run("git", ["-C", project.path, "config", `branch.${branch}.harness-base`, base]);
  if (record.code !== 0) throw new Error(`failed to record base for ${branch}: ${record.stderr || record.stdout}`);
  if (options.parallel) {
    const parallel = await options.run("git", ["-C", project.path, "config", parallelKey(branch), options.parallel]);
    if (parallel.code !== 0) throw new Error(`failed to record the parallel reason for ${branch}: ${parallel.stderr || parallel.stdout}`);
  }
  return { action: exists ? "existing" : "created", branch, name, path, base };
}
