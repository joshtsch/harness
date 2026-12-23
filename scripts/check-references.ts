#!/usr/bin/env tsx
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { promisify } from "node:util";
import { referencesFileName, referencesFilesViolations } from "../src/workload-secrets.js";

// Checks every tracked `.env.op` (ADR-0021) in the current repository. CI runs it on every event,
// so a value pasted into a references file fails even when no agent's commit guard saw the commit.
const exec = promisify(execFile);
const paths = (await exec("git", ["ls-files", "-z"], { maxBuffer: 32 * 1024 * 1024 })).stdout.split("\0").filter((path) => path && posix.basename(path) === referencesFileName);
const violations = referencesFilesViolations(await Promise.all(paths.map(async (path) => ({ path, text: await readFile(path, "utf8") }))));

if (violations.length > 0) {
  for (const violation of violations) console.error(violation);
  console.error("Set values in the workload's 1Password vault; see docs/agents/project-configuration.md#project-1password-resources.");
  process.exitCode = 1;
} else {
  console.log(`${paths.length} references file${paths.length === 1 ? "" : "s"} checked; each holds only 1Password references.`);
}
