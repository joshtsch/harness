import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { constants, homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { onePasswordCommand } from "./custody-store-1password.js";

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
    throw new Error(`No token file for project ${workload} at ${path}; save the project's service account token there with mode 600.`);
  }
  if (!stat.isFile()) throw new Error(`Token path ${path} is not a file.`);
  if (isInside(realpathSync(harnessRoot), realpathSync(path))) throw new Error(`Token file ${path} is inside the harness tree; move it to ~/.config/harness/op/.`);
  if (stat.mode & 0o077) throw new Error(`Token file ${path} is accessible by group or others (mode ${(stat.mode & 0o777).toString(8)}); run chmod 600 ${path}.`);
  const value = readFileSync(path, "utf8").trim();
  if (value === "" || /\s/.test(value)) throw new Error(`Token file ${path} must hold exactly one token.`);
  return value;
}

const referenceLine = /^[A-Za-z_][A-Za-z0-9_]*=op:\/\/\S(?:.*\S)?$/;

/** Accepts only blank lines and `NAME=op://…` references, so the file can never carry a value; returns the names. */
export function checkReferencesFile(path: string): string[] {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`No references file at ${path}; add one NAME=op://<vault>/runtime/NAME line per variable.`);
  }
  // Report line numbers only: a bad line may be a pasted value.
  const bad = text.split(/\r?\n/).flatMap((line, index) => (line === "" || referenceLine.test(line) ? [] : [index + 1]));
  if (bad.length > 0) throw new Error(`References file ${path} may hold only NAME=op://… lines; fix line ${bad.join(", ")}.`);
  return text.split(/\r?\n/).filter(Boolean).map((line) => line.slice(0, line.indexOf("=")));
}

export interface RunWithWorkloadSecretsOptions {
  workload: string;
  references: string;
  command: string[];
  cwd: string;
  harnessRoot: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Collects sensitive stdout through a private process pipe. Never log these chunks. */
  onOutput?: (chunk: Buffer) => void;
}

const forwardedSignals = ["SIGTERM", "SIGHUP"] as const;
// Ctrl-C already reaches op through the process group; the wrapper waits instead of exiting or signalling again.
const ignore = () => {};

/**
 * Runs `command` with the workload's variables injected and resolves to its exit status.
 * The token is set only for the provider CLI: never in this process, and `env -u` strips it before the command starts.
 */
export async function runWithWorkloadSecrets({ workload, references, command, cwd, harnessRoot, home, env = process.env, onOutput }: RunWithWorkloadSecretsOptions): Promise<number> {
  if (command.length === 0) throw new Error("No command to run.");
  const credential = readWorkloadToken(workload, harnessRoot, home);
  checkReferencesFile(references);
  // Inherited OP_* settings (Connect host, sessions, accounts) could change how op authenticates.
  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith("OP_")));
  // `--` keeps a command starting with "-" from being read as an env option; BSD env still treats a leading NAME=value as an assignment.
  // The capture path keeps unmasked values on a private pipe and discards stderr.
  const outputFlags = onOutput ? ["--no-masking"] : [];
  const child = spawn("op", ["run", ...outputFlags, "--env-file", references, "--", "env", "-u", "OP_SERVICE_ACCOUNT_TOKEN", "--", ...command], {
    cwd,
    stdio: onOutput ? ["ignore", "pipe", "ignore"] : "inherit",
    env: { ...childEnv, OP_SERVICE_ACCOUNT_TOKEN: credential },
  });
  if (onOutput) child.stdout!.on("data", onOutput);
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  for (const signal of forwardedSignals) process.on(signal, forward);
  process.on("SIGINT", ignore);
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? "The 1Password CLI (op) is not installed or not on PATH." : `op run failed to start: ${error.message}`)));
      child.once(onOutput ? "close" : "exit", (status: number | null, signal: NodeJS.Signals | null) => resolve(status ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1)));
    });
  } finally {
    for (const signal of forwardedSignals) process.off(signal, forward);
    process.off("SIGINT", ignore);
  }
}

/** The name every committed references file uses; the commit guard, `pnpm check:references` and project CI check its content. */
export const referencesFileName = ".env.op";

const runtimeReference = /^([A-Za-z_][A-Za-z0-9_]*)=op:\/\/([A-Za-z0-9_. -]+)\/runtime\/([A-Za-z_][A-Za-z0-9_]*)$/;

/** Line numbers that are neither blank nor `NAME=op://<vault>/runtime/NAME` with the field named after its variable. */
export function badRuntimeReferenceLines(text: string): number[] {
  return text.split(/\r?\n/).flatMap((line, index) => {
    const match = runtimeReference.exec(line);
    return line === "" || (match && match[1] === match[3]) ? [] : [index + 1];
  });
}

/** One message per references file that holds a line other than a blank or a runtime reference, naming line numbers only since a bad line may be a pasted value. */
export function referencesFilesViolations(files: { path: string; text: string }[]): string[] {
  return files.flatMap(({ path, text }) => {
    const bad = badRuntimeReferenceLines(text);
    return bad.length ? [`${path} may hold only blank lines and NAME=op://<vault>/runtime/NAME references; fix line ${bad.join(", ")}`] : [];
  });
}

/** The one vault and the variable names a references file declares; each field must be named after its variable. */
export function parseWorkloadReferences(path: string): { vault: string; names: string[] } {
  checkReferencesFile(path);
  const text = readFileSync(path, "utf8");
  const bad = badRuntimeReferenceLines(text);
  if (bad.length > 0) throw new Error(`References file ${path} must use NAME=op://<vault>/runtime/NAME; fix line ${bad.join(", ")}.`);
  const matches = text.split(/\r?\n/).filter(Boolean).map((line) => runtimeReference.exec(line)!);
  const vaults = new Set(matches.map((match) => match[2]));
  const names = matches.map((match) => match[1]);
  if (vaults.size !== 1) throw new Error(`References file ${path} must name exactly one vault; found ${vaults.size}.`);
  return { vault: [...vaults][0], names };
}

export type InitStep = { step: string; outcome: "created" | "skipped" | "checked"; detail?: string };

export interface InitWorkloadOptions {
  workload: string;
  references: string;
  harnessRoot: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Owner-run: creates the workload's vault, read-only service account, token file and `runtime` fields, skipping each that exists.
 * Every op call runs as the owner (desktop app unlock); the token passes only through stdin and the mode-600 file.
 */
export function initWorkloadResources({ workload, references, harnessRoot, home = homedir(), env = process.env }: InitWorkloadOptions): InitStep[] {
  const { vault, names } = parseWorkloadReferences(references);
  // Drop what would make op sign in as a service account, Connect server or stale session; OP_ACCOUNT still picks the owner's account.
  const signIn = (name: string) => name === "OP_SERVICE_ACCOUNT_TOKEN" || name.startsWith("OP_CONNECT_") || name.startsWith("OP_SESSION_");
  const ownerEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !signIn(name)));
  const op = (args: string[], { input, extraEnv = {} }: { input?: string; extraEnv?: Record<string, string> } = {}): string => {
    // A service account token picks its own account, so OP_ACCOUNT goes only to owner calls.
    const base = extraEnv.OP_SERVICE_ACCOUNT_TOKEN ? Object.fromEntries(Object.entries(ownerEnv).filter(([name]) => name !== "OP_ACCOUNT")) : ownerEnv;
    const [command, commandArgs] = onePasswordCommand(args, input);
    const result = spawnSync(command, commandArgs, { input, encoding: "utf8", env: { ...base, ...extraEnv }, stdio: ["pipe", "pipe", "inherit"] });
    if (result.error) throw new Error((result.error as NodeJS.ErrnoException).code === "ENOENT" ? "The 1Password CLI (op) is not installed or not on PATH." : `op failed to start: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`op ${args.slice(0, 2).join(" ")} failed (exit ${result.status}).`);
    return result.stdout;
  };
  const steps: InitStep[] = [];

  const vaultNames = (extraEnv?: Record<string, string>) => (JSON.parse(op(["vault", "list", "--format", "json"], { extraEnv })) as { name: string }[]).map((entry) => entry.name);
  if (vaultNames().includes(vault)) steps.push({ step: `vault ${vault}`, outcome: "skipped" });
  else {
    op(["vault", "create", vault]);
    steps.push({ step: `vault ${vault}`, outcome: "created" });
  }

  const tokenPath = workloadTokenPath(workload, home);
  const account = `${workload}-read`;
  if (existsSync(tokenPath)) steps.push({ step: `service account ${account}`, outcome: "skipped", detail: `token file ${tokenPath} exists` });
  else {
    const credential = op(["service-account", "create", account, "--vault", `${vault}:read_items`, "--raw"]).trim();
    if (credential === "" || /\s/.test(credential)) throw new Error(`op service-account create returned no single token; revoke ${account} in Developer > Directory and rerun.`);
    // Try both copies before failing: the token exists only in memory until one of them is saved.
    let fileError: string | undefined;
    try {
      mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
      writeFileSync(tokenPath, `${credential}\n`, { mode: 0o600, flag: "wx" });
    } catch (error) {
      fileError = (error as NodeJS.ErrnoException).code ?? "unknown error";
    }
    // Master copy in the owner's default vault (Private), which no service account can read.
    const masterCopy = { title: `${account} service account token`, category: "API_CREDENTIAL", fields: [{ id: "credential", type: "CONCEALED", label: "credential", value: credential }] };
    let copySaved = true;
    try {
      // The category comes from the JSON only: op refuses a create that also passes --category.
      op(["item", "create", "-"], { input: JSON.stringify(masterCopy) });
      // An ignored template would leave an untitled item and lose the token's only backup; titles only, never values.
      const titles = (JSON.parse(op(["item", "list", "--format", "json"])) as { title: string }[]).map((item) => item.title);
      copySaved = titles.includes(masterCopy.title);
    } catch {
      copySaved = false;
    }
    if (fileError && !copySaved) throw new Error(`Neither ${tokenPath} (${fileError}) nor the master copy could be saved; revoke ${account} in Developer > Directory and rerun.`);
    if (fileError) throw new Error(`Writing ${tokenPath} failed (${fileError}); copy the token from the Private vault item "${masterCopy.title}" into it with mode 600.`);
    if (!copySaved) throw new Error(`Saving the token's master copy failed; copy ${tokenPath} into a Private vault item yourself.`);
    steps.push({ step: `service account ${account}`, outcome: "created", detail: `token written to ${tokenPath}` });
    steps.push({ step: "token master copy", outcome: "created", detail: `"${masterCopy.title}" in your Private vault` });
  }

  const runtime = (JSON.parse(op(["item", "list", "--vault", vault, "--format", "json"])) as { id: string; title: string }[]).filter((item) => item.title === "runtime");
  if (runtime.length > 1) throw new Error(`Vault ${vault} holds ${runtime.length} items titled runtime; keep one.`);
  if (runtime.length === 0) {
    const item = { title: "runtime", category: "SECURE_NOTE", fields: names.map((name) => ({ label: name, type: "CONCEALED", value: "" })) };
    op(["item", "create", "--vault", vault, "-"], { input: JSON.stringify(item) });
    steps.push({ step: "runtime item", outcome: "created", detail: `empty fields ${names.join(", ")}` });
  } else {
    // Only labels are kept; values are dropped as soon as the JSON is parsed.
    const labels = new Set((JSON.parse(op(["item", "get", runtime[0].id, "--vault", vault, "--format", "json"])) as { fields?: { label?: string }[] }).fields?.map((field) => field.label));
    const missing = names.filter((name) => !labels.has(name));
    if (missing.length === 0) steps.push({ step: "runtime item", outcome: "skipped", detail: "every field exists" });
    else {
      op(["item", "edit", runtime[0].id, "--vault", vault, ...missing.map((name) => `${name}[password]=`)]);
      steps.push({ step: "runtime item", outcome: "created", detail: `added empty fields ${missing.join(", ")}` });
    }
  }

  const scoped = readWorkloadToken(workload, harnessRoot, home);
  const visible = vaultNames({ OP_SERVICE_ACCOUNT_TOKEN: scoped });
  if (visible.length !== 1 || visible[0] !== vault) throw new Error(`Service account ${account} should see only vault ${vault} but sees ${visible.length}; revoke it and rerun.`);
  steps.push({ step: "service account scope", outcome: "checked", detail: `sees only ${vault}` });
  return steps;
}
