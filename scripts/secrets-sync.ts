#!/usr/bin/env tsx
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadProjectsConfig } from "../src/project-config.js";
import { describeTarget, hcpSettings, isSyncTarget, pushHcpSecrets, pushSecrets, readOwnerHcpToken, syncTargets } from "../src/secret-sync.js";
import { checkReferencesFile, runWithWorkloadSecrets } from "../src/workload-secrets.js";

const usage = `Usage: pnpm secrets:sync <project> --to ${syncTargets.join("|")} [--dry-run]`;
// Internal: the script re-runs itself under the provider with this flag to push the resolved values.
const resolvedFlag = "--resolved";
const argv = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [workload, ...flags] = argv;
const toIndex = flags.indexOf("--to");
const target = toIndex === -1 ? undefined : flags[toIndex + 1];
const dryRun = flags.includes("--dry-run");
const resolved = flags.includes(resolvedFlag);
const known = flags.filter((flag, index) => index === toIndex || index === toIndex + 1 || flag === "--dry-run" || flag === resolvedFlag);
if (!workload || workload.startsWith("-") || !target || !isSyncTarget(target) || known.length !== flags.length || (resolved && (dryRun || target === "hcp"))) fail(usage);

const harnessRoot = resolve(import.meta.dirname, "..");
let projects;
try {
  projects = await loadProjectsConfig(resolve("projects.yml"), { resolveEnvironment: false });
} catch {
  // YAML parser errors can contain private source values.
  fail("Unable to load project configuration; validate projects.yml and projects.local.yml.");
}
const project = Object.hasOwn(projects, workload) ? projects[workload] : undefined;
if (!project) fail(`Unknown project ${workload}; run pnpm projects to list configured names.`);
if (!project.secretReferences) fail(`Project ${workload} has no references file; set projects.${workload}.secret_references (see docs/agents/project-configuration.md).`);
const targets = project.secretSync ?? {};
if (!targets[target]) fail(`Project ${workload} has no ${target} target; set projects.${workload}.secret_sync.${target} in projects.local.yml.`);
// pnpm runs scripts from the harness root; INIT_CWD is the checkout the caller ran it from.
const cwd = process.env.INIT_CWD ?? process.cwd();
const references = resolve(cwd, project.secretReferences);

try {
  const names = checkReferencesFile(references);
  if (names.length === 0) fail(`References file ${references} names no variables.`);
  // The workload's own TF_CLOUD_ORGANIZATION beats a shell-wide export.
  const declaresOrganization = names.includes("TF_CLOUD_ORGANIZATION");
  const shellOrganization = process.env.TF_VAR_tfe_organization;
  const hcp = target === "hcp" ? {
    organization: project.hcpOrganization || (declaresOrganization ? "$TF_CLOUD_ORGANIZATION" : shellOrganization) || "",
    workspace: project.hcpWorkspace!,
  } : undefined;
  if (hcp && !hcp.organization) fail(`Set projects.${workload}.hcp_organization or TF_VAR_tfe_organization, or declare TF_CLOUD_ORGANIZATION in the references file, to sync to hcp.`);
  const destination = describeTarget(target, targets, hcp);
  const clashes = target === "hcp" ? names.filter((name) => hcpSettings.includes(name)) : [];
  if (clashes.length > 0) fail(`The references file names ${clashes.join(", ")}, reserved for HCP sync. Remove those names from the workload references before syncing to hcp.`);
  if (dryRun) {
    console.log(`Would copy to ${destination}:`);
    for (const name of names) console.log(`  ${name}`);
  } else if (target === "hcp") {
    const env = { ...process.env, TFE_TOKEN: undefined };
    const credential = await readOwnerHcpToken(env);
    const values = await resolveHcpValues(names, { workload, references, harnessRoot, env });
    const organization = project.hcpOrganization || (declaresOrganization ? values.TF_CLOUD_ORGANIZATION : undefined) || shellOrganization;
    if (!organization) fail("TF_CLOUD_ORGANIZATION resolved to an empty value; fill it in the project's runtime item.");
    const workspace = { organization, workspace: project.hcpWorkspace! };
    await pushHcpSecrets(values, workspace, env, credential);
    console.log(`Copied ${names.join(", ")} to ${describeTarget(target, targets, workspace)}.`);
  } else if (resolved) {
    const values = Object.fromEntries(names.map((name) => {
      const value = process.env[name];
      if (value === undefined) fail(`${name} was not resolved; check the references file.`);
      return [name, value];
    }));
    await pushSecrets({ target, targets, values, cwd, env: process.env });
    console.log(`Copied ${names.join(", ")} to ${destination}.`);
  } else {
    const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
    process.exitCode = await runWithWorkloadSecrets({
      workload,
      references,
      command: [process.execPath, "--import", tsx, import.meta.filename, workload, "--to", target, resolvedFlag],
      // The child loads projects.yml from here like this run did, and still finds the checkout through INIT_CWD.
      cwd: process.cwd(),
      harnessRoot,
    });
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function resolveHcpValues(
  names: string[],
  options: { workload: string; references: string; harnessRoot: string; env: NodeJS.ProcessEnv },
): Promise<Record<string, string>> {
  // Only workload values cross this pipe. The owner token stays in the original process.
  const output: Buffer[] = [];
  const status = await runWithWorkloadSecrets({
    ...options,
    command: [process.execPath, "--eval",
      "process.stdout.write(JSON.stringify(Object.fromEntries(process.argv.slice(1).map(name => [name, process.env[name]]))))",
      "--", ...names],
    cwd: process.cwd(),
    onOutput: (chunk) => output.push(chunk),
  });
  if (status !== 0) fail(`Unable to resolve workload variables for HCP sync (exit ${status}).`);
  let values: unknown;
  try {
    values = JSON.parse(Buffer.concat(output).toString("utf8"));
  } catch {
    fail("Unable to read resolved workload variables for HCP sync.");
  }
  return Object.fromEntries(names.map((name) => {
    const value = values && typeof values === "object" && Object.hasOwn(values, name)
      ? (values as Record<string, unknown>)[name]
      : undefined;
    if (typeof value !== "string") fail(`${name} was not resolved; check the references file.`);
    return [name, value];
  }));
}
