#!/usr/bin/env tsx
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadProjectsConfig } from "../src/project-config.js";
import { describeTarget, hcpSettings, hcpSyncTokenEnv, isSyncTarget, pushSecrets, readOwnerHcpToken, syncTargets } from "../src/secret-sync.js";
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
if (!workload || workload.startsWith("-") || !target || !isSyncTarget(target) || known.length !== flags.length || (dryRun && resolved)) fail(usage);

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
  // The workload's own TF_CLOUD_ORGANIZATION beats a shell-wide export; it has a value only under op run.
  const declaresOrganization = names.includes("TF_CLOUD_ORGANIZATION");
  const workloadOrganization = declaresOrganization ? (resolved ? process.env.TF_CLOUD_ORGANIZATION : "$TF_CLOUD_ORGANIZATION") : undefined;
  const hcp = target === "hcp" ? { organization: project.hcpOrganization || workloadOrganization || process.env.TF_VAR_tfe_organization || "", workspace: project.hcpWorkspace! } : undefined;
  if (hcp && !hcp.organization) fail(declaresOrganization
    ? "TF_CLOUD_ORGANIZATION resolved to an empty value; fill it in the project's runtime item."
    : `Set projects.${workload}.hcp_organization or TF_VAR_tfe_organization, or declare TF_CLOUD_ORGANIZATION in the references file, to sync to hcp.`);
  const destination = describeTarget(target, targets, hcp);
  const clashes = target === "hcp" ? names.filter((name) => hcpSettings.includes(name)) : [];
  if (clashes.length > 0) fail(`The references file names ${clashes.join(", ")}, reserved for HCP sync. Remove those names from the workload references before syncing to hcp.`);
  if (dryRun) {
    console.log(`Would copy to ${destination}:`);
    for (const name of names) console.log(`  ${name}`);
  } else if (resolved) {
    const values = Object.fromEntries(names.map((name) => {
      const value = process.env[name];
      if (value === undefined) fail(`${name} was not resolved; check the references file.`);
      return [name, value];
    }));
    await pushSecrets({ target, targets, values, cwd, env: process.env, hcp });
    console.log(`Copied ${names.join(", ")} to ${destination}.`);
  } else {
    const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
    // Read the owner's token here: op run strips OP_ACCOUNT, and a missing item then costs no service account request.
    const env = target === "hcp"
      ? { ...process.env, TFE_TOKEN: undefined, [hcpSyncTokenEnv]: await readOwnerHcpToken() }
      : process.env;
    process.exitCode = await runWithWorkloadSecrets({
      env,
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
