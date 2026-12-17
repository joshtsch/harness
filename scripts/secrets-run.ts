#!/usr/bin/env tsx
import { resolve } from "node:path";
import { loadProjectsConfig } from "../src/project-config.js";
import { runWithWorkloadSecrets } from "../src/workload-secrets.js";

const usage = "Usage: pnpm secrets:run <project> -- <command> [args...]";
const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const [workload, ...rest] = split === -1 ? argv : argv.slice(0, split);
const command = split === -1 ? [] : argv.slice(split + 1);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!workload || workload.startsWith("-") || rest.length > 0 || command.length === 0) fail(usage);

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
  process.exitCode = await runWithWorkloadSecrets({
    workload,
    references: resolve(cwd, project.secretReferences),
    command,
    cwd,
    harnessRoot: resolve(import.meta.dirname, ".."),
  });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
