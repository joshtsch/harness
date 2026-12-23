export type StackCommandRunner = (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface OpenChangeRequest {
  number: number;
  url: string;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  author?: { is_bot?: boolean } | null;
}

/** Where agents read when starting from the default branch is right. */
export const stackGuidance = "docs/agents/session-lifecycle.md#when-to-start-from-the-default-branch";

/** Open work that new work stacks on. Drafts are parked; forks and bots are not ours to build on; parallel branches land on their own. */
export function stackMembers(open: OpenChangeRequest[], parallelBranches: ReadonlySet<string>): OpenChangeRequest[] {
  return open.filter((request) => !request.isDraft && !request.isCrossRepository && !request.author?.is_bot && !parallelBranches.has(request.headRefName));
}

/** Members that no other member is based on. */
export function stackTips(members: OpenChangeRequest[]): OpenChangeRequest[] {
  const bases = new Set(members.map(({ baseRefName }) => baseRefName));
  return members.filter(({ headRefName }) => !bases.has(headRefName));
}

/** Members other than `branch` and everything stacked on top of it. */
export function membersBelow(members: OpenChangeRequest[], branch: string): OpenChangeRequest[] {
  const above = new Set([branch]);
  for (let size = 0; size !== above.size;) {
    size = above.size;
    for (const { headRefName, baseRefName } of members) if (above.has(baseRefName)) above.add(headRefName);
  }
  return members.filter(({ headRefName }) => !above.has(headRefName));
}

export function describeTips(tips: OpenChangeRequest[]): string {
  return tips.map(({ headRefName, url }) => `${headRefName} (${url})`).join(", ");
}

/** Lists open change requests. `repository` is anything `gh -R` accepts; without it, gh uses its working directory. */
export async function listOpenChangeRequests(repository: string | undefined, run: StackCommandRunner): Promise<OpenChangeRequest[]> {
  const result = await run("gh", ["pr", "list", ...(repository ? ["-R", repository] : []), "--state", "open", "--limit", "1000", "--json", "number,url,headRefName,baseRefName,isDraft,isCrossRepository,author"]);
  if (result.code !== 0) throw new Error(`cannot list open change requests: ${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout) as OpenChangeRequest[];
}

export const parallelKey = (branch: string): string => `branch.${branch}.harness-parallel`;

/** Branches of this clone recorded as deliberately started from the default branch. */
export async function readParallelBranches(projectPath: string, run: StackCommandRunner): Promise<Set<string>> {
  const result = await run("git", ["-C", projectPath, "config", "--name-only", "--get-regexp", "^branch\\..*\\.harness-parallel$"]);
  if (result.code === 1) return new Set();
  if (result.code !== 0) throw new Error(`cannot read parallel branches: ${result.stderr || result.stdout}`);
  return new Set(result.stdout.trim().split("\n").map((key) => key.slice("branch.".length, -".harness-parallel".length)));
}

/** The branch new work starts from: the one stack tip, or undefined when nothing is waiting for review. */
export async function resolveStackBase(projectPath: string, run: StackCommandRunner): Promise<string | undefined> {
  const origin = await run("git", ["-C", projectPath, "remote", "get-url", "origin"]);
  if (origin.code !== 0) throw new Error(`cannot read the origin of ${projectPath}`);
  const url = origin.stdout.trim();
  if (!/github\.com[:/]/.test(url)) return undefined;
  const tips = stackTips(stackMembers(await listOpenChangeRequests(url, run), await readParallelBranches(projectPath, run)));
  if (tips.length > 1) {
    throw new Error(`more than one stack is open: ${describeTips(tips)}. Pass --base <branch> for the one this work builds on (the newest when none applies), or --parallel "<reason>" for a fix that must land first; see ${stackGuidance}`);
  }
  return tips[0]?.headRefName;
}

/** Why a change request into the default branch skips the open stack; undefined when it does not. */
export function stackViolation(input: { branch: string; members: OpenChangeRequest[] }): string | undefined {
  const tips = stackTips(membersBelow(input.members, input.branch));
  if (!tips.length) return undefined;
  return `${input.branch} targets the default branch while other work awaits review: ${describeTips(tips)}. Merge the tip into this branch, rerun its gates and pass --base <tip>. If this fix must land first, record why with: git config ${parallelKey(input.branch)} "<reason>". See ${stackGuidance}`;
}
