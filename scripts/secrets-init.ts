#!/usr/bin/env tsx
import { resolve } from "node:path";
import { loadProjectsConfig } from "../src/project-config.js";
import { initWorkloadResources } from "../src/workload-secrets.js";

const usage = "Usage: pnpm secrets:init <project>   (owner-run, in your own terminal)";
const [workload, ...rest] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!workload || workload.startsWith("-") || rest.length > 0) fail(usage);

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

// pnpm runs scripts from the harness root; INIT_CWD is the checkout the caller ran it from.
const cwd = process.env.INIT_CWD ?? process.cwd();
try {
  const steps = initWorkloadResources({ workload, references: resolve(cwd, project.secretReferences), harnessRoot: resolve(import.meta.dirname, "..") });
  for (const { step, outcome, detail } of steps) console.log(`${outcome.padEnd(8)} ${step}${detail ? ` (${detail})` : ""}`);
  console.log("Fill in empty runtime fields in the 1Password app; values never pass through this command.");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
