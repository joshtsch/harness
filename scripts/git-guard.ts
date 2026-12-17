#!/usr/bin/env tsx
// Checks a Claude Code Bash tool call before it runs `git commit` or publishes an
// issue or change-request body with `gh`. Exit 2 blocks the call.
import { execFile } from "node:child_process";
import { posix } from "node:path";
import { promisify } from "node:util";
import { commitGuardViolations, parseCommitInvocation, parsePublishBodies, publishBodyViolations, referencesFileName } from "../src/git-guard.js";

const exec = promisify(execFile);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const event = JSON.parse(input || "{}") as { cwd?: string; tool_input?: { command?: string } };
const command = event.tool_input?.command ?? "";
const cwd = event.cwd ?? process.cwd();

const published = (await Promise.all(parsePublishBodies(command, cwd).map(publishBodyViolations))).flat();
if (published.length) {
  console.error("Harness publication guard blocked this gh call; fix the body source, then rerun:");
  for (const violation of published) console.error(`- ${violation}`);
  process.exit(2);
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
const [branch, names, diff] = await Promise.all([
  git("symbolic-ref", "--short", "HEAD"),
  git("diff", "--cached", "--name-only", "-z"),
  git("diff", "--cached", "--no-ext-diff", "--no-textconv", "--binary", "--unified=0"),
]);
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
});
if (violations.length) {
  console.error(`Harness commit guard blocked this commit in ${invocation.directory}:`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(2);
}
