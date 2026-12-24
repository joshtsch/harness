import { findSensitiveContent } from "../sensitive-content.js";

export interface SessionInput {
  projectList: string;
  issueKey: string;
  goal: string;
  overwriteEnvFiles: boolean;
  base?: string;
  parallel?: string;
}

const usage = "Usage: pnpm setup:session [--refresh] [--overwrite-env-files] [--base <origin-branch> | --parallel <reason>] --goal <goal> <project-a,project-b> <issue-number>";

export function parseSessionArgs(input: string[]): SessionInput {
  const args = [...input];
  const takeOption = (name: string): string | undefined => {
    const index = args.indexOf(name);
    if (index < 0) return undefined;
    const [, value] = args.splice(index, 2);
    if (!value || value.startsWith("-") || args.includes(name)) throw new Error(usage);
    return value;
  };
  const base = takeOption("--base");
  const parallel = takeOption("--parallel");
  if (base && parallel) throw new Error(usage);
  if (args.filter((arg) => arg === "--refresh").length > 1) throw new Error(usage);
  if (args.filter((arg) => arg === "--overwrite-env-files").length > 1) throw new Error(usage);
  if (args.filter((arg) => arg === "--goal").length !== 1) throw new Error(usage);
  const goalIndex = args.indexOf("--goal");
  const rawGoal = args[goalIndex + 1];
  const goal = rawGoal?.trim();
  if (!goal || goal.startsWith("--") || goal.length > 1000 || /[\u0000-\u001f\u007f]/.test(rawGoal)) throw new Error("goal must be one non-empty line of at most 1000 characters");
  if (findSensitiveContent(`+${goal}`).length > 0) throw new Error("goal must not contain likely secrets or PII");
  const positional = args.filter((arg, index) => arg !== "--refresh" && arg !== "--overwrite-env-files" && index !== goalIndex && index !== goalIndex + 1);
  const [projectList, second, third, ...extra] = positional;
  if (!projectList || !second || extra.length > 0) throw new Error(usage);
  if (second === "--exploratory") throw new Error("issue number required; open a tracker issue before implementation");
  if (third) throw new Error(usage);
  if (base && projectList.includes(",")) throw new Error("--base names a branch of one project; set up each project separately");
  const issueNumber = Number(second);
  if (!/^\d+$/.test(second) || !Number.isSafeInteger(issueNumber) || issueNumber < 1 || String(issueNumber) !== second) throw new Error("issue key must be a canonical positive GitHub issue number");
  return { projectList, issueKey: second, goal, overwriteEnvFiles: args.includes("--overwrite-env-files"), ...(base ? { base } : {}), ...(parallel ? { parallel } : {}) };
}
