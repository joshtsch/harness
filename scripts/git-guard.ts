#!/usr/bin/env tsx
// Checks a Claude Code Bash tool call before it runs `git commit` or `git push`, or publishes an
// issue or change-request body with `gh`, and that a new change request does not
// skip the open stack. Exit 2 blocks the call.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { posix, resolve } from "node:path";
import { promisify } from "node:util";
import { describeTips, parallelKey, readParallelBranches, readWaitingWork, stackGuidance, stackTips } from "../src/change-request-stack.js";
import { commitGuardViolations, issueLabelGuidance, parseChangeRequestCreations, parseCommitInvocation, parsePublishBodies, parsePushInvocations, pushGuardViolation, publishBodyViolations, referencesFileName, repositorySlug, unlabeledIssueCreations } from "../src/git-guard.js";
import { loadProjectsConfig } from "../src/project-config.js";

const exec = promisify(execFile);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const event = JSON.parse(input || "{}") as { cwd?: string; tool_input?: { command?: string } };
const command = event.tool_input?.command ?? "";
const cwd = event.cwd ?? process.cwd();

const attempt = (file: string, args: string[]) => exec(file, args).then(({ stdout }) => stdout.trim(), () => undefined);
const originOf = (directory: string) => attempt("git", ["-C", directory, "remote", "get-url", "origin"]);

// Workflow labels exist only in the harness and its configured projects. A target
// that cannot be identified counts as one of them.
const usesWorkflowLabels = async ({ directory, repository }: { directory: string; repository?: string }): Promise<boolean> => {
  const reference = repository ?? await originOf(directory);
  // The guard does not expand shell variables.
  if (!reference || /[$`]/.test(reference)) return true;
  const root = resolve(import.meta.dirname, "..");
  const [harness, projects] = await Promise.all([originOf(root), loadProjectsConfig(resolve(root, "projects.yml"), { resolveEnvironment: false }).catch(() => undefined)]);
  if (!harness || !projects) return true;
  const managed = [harness, ...Object.values(projects).flatMap((project) => [project.remote, project.issueTracker.repository])];
  return managed.some((candidate) => candidate && repositorySlug(candidate) === repositorySlug(reference));
};
const unlabeled = await Promise.all(unlabeledIssueCreations(command, cwd).map(usesWorkflowLabels));

const published = [...(unlabeled.includes(true) ? [issueLabelGuidance] : []), ...(await Promise.all(parsePublishBodies(command, cwd).map(publishBodyViolations))).flat()];
if (published.length) {
  console.error("Harness publication guard blocked this gh call; fix it, then rerun:");
  for (const violation of published) console.error(`- ${violation}`);
  process.exit(2);
}

for (const { directory, repository, base, head } of parseChangeRequestCreations(command, cwd)) {
  const block = (reason: string) => {
    console.error("Harness stack guard blocked this change request:");
    console.error(`- ${reason}`);
    process.exit(2);
  };
  if (!existsSync(directory)) block(`cannot find ${directory}; use a literal path, since the guard does not expand shell variables`);
  const run = async (file: string, args: string[]) => exec(file, args, { cwd: directory, maxBuffer: 32 * 1024 * 1024 })
    .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }))
    .catch((error: { code?: unknown; stdout?: string; stderr?: string }) => ({ code: typeof error.code === "number" ? error.code : 127, stdout: error.stdout ?? "", stderr: error.stderr ?? "" }));
  const view = async (...args: string[]) => {
    const result = await run("gh", ["repo", "view", ...args, "--json", "url,defaultBranchRef"]);
    return result.code === 0 ? JSON.parse(result.stdout) as { url: string; defaultBranchRef: { name: string } } : undefined;
  };
  const [target, local] = await Promise.all([view(...(repository ? [repository] : [])), repository ? view() : undefined]);
  // Not on a branch or gh failed: let gh report its own error.
  if (!target) continue;
  const defaultBranch = target.defaultBranchRef.name;
  if (base && base !== defaultBranch) continue;
  const branch = head?.replace(/^[^:]*:/, "") ?? (await run("git", ["symbolic-ref", "--short", "HEAD"])).stdout.trim();
  if (!branch) continue;
  // Parallel records live in the target's own clone.
  const inTarget = !repository || local?.url === target.url;
  const parallel = inTarget ? await readParallelBranches(directory, run).catch(() => new Set<string>()) : new Set<string>();
  if (parallel.has(branch)) continue;
  const work = await readWaitingWork({ repository, defaultBranch, parallel }, run).catch(() => undefined);
  const tips = stackTips(work ?? [], branch);
  if (!tips.length) continue;
  block(`${branch} targets ${defaultBranch} while other work awaits review: ${describeTips(tips)}. Merge the tip into this branch, rerun its gates and pass --base <tip>. If this fix must land first, record why with: git config ${parallelKey(branch)} "<reason>"${inTarget ? "" : ", and run gh from the branch's worktree, where that record is kept"}. See ${stackGuidance}`);
}

for (const push of parsePushInvocations(command, cwd)) {
  const { checkedOut, directory } = push;
  const git = (...args: string[]) => attempt("git", ["-C", directory, ...args]);
  const named = checkedOut && (checkedOut.certain ? checkedOut.name : await git("rev-parse", "--abbrev-ref", "--verify", "--quiet", checkedOut.name) ?? (await git("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${checkedOut.name}`) && checkedOut.name));
  const branch = named || await git("symbolic-ref", "--short", "HEAD");
  const violation = pushGuardViolation(push, branch)
    ?? (push.pushesCurrentBranch && !existsSync(directory) ? `cannot find ${directory} to see which branch this pushes; use a literal path, since the guard does not expand shell variables` : undefined);
  if (violation) {
    console.error(`Harness push guard blocked this push:\n- ${violation}`);
    process.exit(2);
  }
}

const invocation = parseCommitInvocation(command, cwd);
if (!invocation) process.exit(0);

const git = async (...args: string[]): Promise<string | undefined> => {
  try {
    return (await exec("git", ["-C", invocation.directory, ...args], { maxBuffer: 32 * 1024 * 1024 })).stdout;
  } catch {
    return undefined;
  }
};
const [branch, names, diff, merging, whitespace] = await Promise.all([
  git("symbolic-ref", "--short", "HEAD"),
  git("diff", "--cached", "--name-only", "-z"),
  git("diff", "--cached", "--no-ext-diff", "--no-textconv", "--binary", "--unified=0"),
  git("rev-parse", "--verify", "--quiet", "MERGE_HEAD"),
  // Exits nonzero when it finds something, with the findings on standard output.
  exec("git", ["-C", invocation.directory, "diff", "--cached", "--check"], { maxBuffer: 32 * 1024 * 1024 }).then(() => undefined, (error: { stdout?: string }) => error.stdout),
]);
// A merge commit carries the other branch's whitespace; only leftover conflict markers are its own.
const whitespaceErrors = merging ? whitespace?.split("\n").filter((line) => line.endsWith(": leftover conflict marker")).join("\n") : whitespace;
// Not a repository or git failed: let git report its own error.
if (names === undefined || diff === undefined) process.exit(0);

const stagedPaths = names.split("\0").filter(Boolean);
// Check the staged blob, which is what gets committed; a deleted references file has none and needs no check.
const deleted = new Set((await git("diff", "--cached", "--name-only", "-z", "--diff-filter=D"))?.split("\0") ?? []);
const references = stagedPaths.filter((path) => posix.basename(path) === referencesFileName && !deleted.has(path));
const stagedReferences = Object.fromEntries(await Promise.all(references.map(async (path) => [path, await git("show", `:${path}`)] as const)));
const violations = commitGuardViolations({
  branch: branch?.trim(),
  stagedPaths: stagedPaths.filter((path) => !deleted.has(path) || posix.basename(path) !== referencesFileName),
  stagedDiff: diff,
  stagesChanges: invocation.stagesChanges,
  stagedReferences,
  ...(whitespaceErrors ? { whitespaceErrors } : {}),
});
if (violations.length) {
  console.error(`Harness commit guard blocked this commit in ${invocation.directory}:`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(2);
}
