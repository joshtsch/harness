import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { constants, homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

// The only module that names the secrets provider's CLI (ADR-0021): a provider switch changes only this file.

/** Where a workload's read-only service account token lives on this machine. */
export function workloadTokenPath(workload: string, home = homedir()): string {
  return join(home, ".config", "harness", "op", `${workload}.token`);
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Reads the token after checking its file; errors name the file, never its contents. */
export function readWorkloadToken(workload: string, harnessRoot: string, home = homedir()): string {
  const path = workloadTokenPath(workload, home);
  let stat;
  try {
    stat = statSync(path);
  } catch {
    throw new Error(`No token file for workload ${workload} at ${path}; save the workload's service account token there with mode 600.`);
  }
  if (!stat.isFile()) throw new Error(`Token path ${path} is not a file.`);
  if (isInside(realpathSync(harnessRoot), realpathSync(path))) throw new Error(`Token file ${path} is inside the harness tree; move it to ~/.config/harness/op/.`);
  if (stat.mode & 0o077) throw new Error(`Token file ${path} is accessible by group or others (mode ${(stat.mode & 0o777).toString(8)}); run chmod 600 ${path}.`);
  const value = readFileSync(path, "utf8").trim();
  if (value === "" || /\s/.test(value)) throw new Error(`Token file ${path} must hold exactly one token.`);
  return value;
}

const referenceLine = /^[A-Za-z_][A-Za-z0-9_]*=op:\/\/\S(?:.*\S)?$/;

/** Accepts only blank lines and `NAME=op://…` references, so the file can never carry a value. */
export function checkReferencesFile(path: string): void {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`No references file at ${path}; add one NAME=op://<vault>/runtime/NAME line per variable.`);
  }
  // Report line numbers only: a bad line may be a pasted value.
  const bad = text.split(/\r?\n/).flatMap((line, index) => (line === "" || referenceLine.test(line) ? [] : [index + 1]));
  if (bad.length > 0) throw new Error(`References file ${path} may hold only NAME=op://… lines; fix line ${bad.join(", ")}.`);
}

export interface RunWithWorkloadSecretsOptions {
  workload: string;
  references: string;
  command: string[];
  cwd: string;
  harnessRoot: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
}

/** Runs `command` with the workload's variables injected; returns its exit status. The token is set only in the provider CLI's environment, never in this process's. */
export function runWithWorkloadSecrets({ workload, references, command, cwd, harnessRoot, home, env = process.env }: RunWithWorkloadSecretsOptions): number {
  if (command.length === 0) throw new Error("No command to run.");
  const credential = readWorkloadToken(workload, harnessRoot, home);
  checkReferencesFile(references);
  const result = spawnSync("op", ["run", "--env-file", references, "--", ...command], {
    cwd,
    stdio: "inherit",
    env: { ...env, OP_SERVICE_ACCOUNT_TOKEN: credential },
  });
  if (result.error) throw new Error((result.error as NodeJS.ErrnoException).code === "ENOENT" ? "The 1Password CLI (op) is not installed or not on PATH." : `op run failed to start: ${result.error.message}`);
  return result.status ?? (result.signal ? 128 + (constants.signals[result.signal] ?? 0) : 1);
}
