export type StackCommandRunner = (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface OpenChangeRequest {
  url: string;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  author?: { is_bot?: boolean } | null;
}

/** An open change request that new work stacks on, with every branch below it down to the stack's root. */
export interface WaitingWork {
  branch: string;
  url: string;
  below: string[];
}

/** Where agents read when starting from the default branch is right. */
export const stackGuidance = "docs/agents/session-lifecycle.md#when-to-start-from-the-default-branch";

/** Places each open change request in its stack. Parked and parallel ones still link the work above them to the work below. */
function placeInStacks(open: OpenChangeRequest[], defaultBranch: string): { request: OpenChangeRequest; below: string[] }[] {
  // A fork's branch may share a name with one of ours; the default branch heads promotion requests, not work.
  const own = open.filter(({ isCrossRepository, headRefName }) => !isCrossRepository && headRefName !== defaultBranch);
  const baseOf = new Map(own.map(({ headRefName, baseRefName }) => [headRefName, baseRefName]));
  return own.map((request) => {
    const below: string[] = [];
    for (let base: string | undefined = request.baseRefName; base && !below.includes(base); base = baseOf.get(base)) below.push(base);
    return { request, below };
  });
}

/** Branches that stacks rest on, other than the default branch. */
export function otherRoots(open: OpenChangeRequest[], defaultBranch: string): string[] {
  return [...new Set(placeInStacks(open, defaultBranch).map(({ below }) => below.at(-1)!))].filter((root) => root !== defaultBranch);
}

/**
 * Open work that new work stacks on. Drafts are parked, bots are not ours to build on, and parallel branches land on
 * their own. A stack resting on another branch counts only when that branch already merged; otherwise it targets a
 * long-lived branch, such as a release.
 */
export function waitingWork(open: OpenChangeRequest[], defaultBranch: string, parallel: ReadonlySet<string> = new Set(), mergedRoots: ReadonlySet<string> = new Set()): WaitingWork[] {
  return placeInStacks(open, defaultBranch)
    .filter(({ request, below }) => !request.isDraft && !request.author?.is_bot && !parallel.has(request.headRefName) && (below.at(-1) === defaultBranch || mergedRoots.has(below.at(-1)!)))
    .map(({ request, below }) => ({ branch: request.headRefName, url: request.url, below }));
}

/** The top of each stack. With `branch`, leaves out that branch and everything stacked on it. */
export function stackTips(work: WaitingWork[], branch?: string): WaitingWork[] {
  const others = work.filter((item) => item.branch !== branch && !(branch && item.below.includes(branch)));
  return others.filter((item) => !others.some(({ below }) => below.includes(item.branch)));
}

export function describeTips(tips: WaitingWork[]): string {
  return tips.map(({ branch, url }) => `${branch} (${url})`).join(", ");
}

/** Reads the open work of a repository. `repository` is anything `gh -R` accepts; without it, gh uses its working directory. */
export async function readWaitingWork(options: { repository?: string; defaultBranch: string; parallel: ReadonlySet<string> }, run: StackCommandRunner): Promise<WaitingWork[]> {
  const list = async (...args: string[]) => {
    const result = await run("gh", ["pr", "list", ...(options.repository ? ["-R", options.repository] : []), ...args]);
    if (result.code !== 0) throw new Error(`cannot list change requests: ${result.stderr || result.stdout}`);
    return JSON.parse(result.stdout);
  };
  const open: OpenChangeRequest[] = await list("--state", "open", "--limit", "1000", "--json", "url,headRefName,baseRefName,isDraft,isCrossRepository,author");
  const roots = otherRoots(open, options.defaultBranch);
  const merged = await Promise.all(roots.map(async (root) => (await list("--state", "merged", "--head", root, "--limit", "1", "--json", "url")).length > 0));
  return waitingWork(open, options.defaultBranch, options.parallel, new Set(roots.filter((_, index) => merged[index])));
}

export const parallelKey = (branch: string): string => `branch.${branch}.harness-parallel`;

/** Branches of this clone recorded as deliberately started from the default branch. */
export async function readParallelBranches(projectPath: string, run: StackCommandRunner): Promise<Set<string>> {
  const result = await run("git", ["-C", projectPath, "config", "--name-only", "--get-regexp", "^branch\\..*\\.harness-parallel$"]);
  if (result.code === 1) return new Set();
  if (result.code !== 0) throw new Error(`cannot read parallel branches: ${result.stderr || result.stdout}`);
  return new Set(result.stdout.trim().split("\n").map((key) => key.slice("branch.".length, -".harness-parallel".length)));
}

/** Tips of the stacks open in a project clone, apart from `branch` and the work on top of it. Empty when origin is not on GitHub. */
export async function readProjectTips(project: { path: string; defaultBranch: string }, branch: string, run: StackCommandRunner): Promise<WaitingWork[]> {
  const origin = await run("git", ["-C", project.path, "remote", "get-url", "origin"]);
  if (origin.code !== 0) throw new Error(`cannot read the origin of ${project.path}`);
  const repository = origin.stdout.trim();
  if (!/github\.com[:/]/.test(repository)) return [];
  const parallel = await readParallelBranches(project.path, run);
  return stackTips(await readWaitingWork({ repository, defaultBranch: project.defaultBranch, parallel }, run), branch);
}
