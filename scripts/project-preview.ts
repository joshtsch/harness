#!/usr/bin/env tsx
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createPreviewProcessor, installPreviewHook, previewHookInstalled } from "../src/preview.js";
import { loadProjectsConfig } from "../src/project-config.js";

const usage = "Usage: pnpm preview:install <project>\n       pnpm preview:process <project> [--once] [--dry-run]";
const [action, name, ...flags] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const allowedFlags = action === "process" ? ["--once", "--dry-run"] : [];
if ((action !== "install" && action !== "process") || !name || name.startsWith("-") || flags.some((flag) => !allowedFlags.includes(flag))) fail(usage);

let projects;
try {
  projects = await loadProjectsConfig(resolve("projects.yml"), { resolveEnvironment: false });
} catch {
  // YAML parser errors can contain private source values.
  fail("Unable to load project configuration; validate projects.yml and projects.local.yml.");
}
const project = projects[name];
if (!project) fail(`Unknown project ${name}; run pnpm projects to list configured names.`);
const { preview } = project;
if (!preview) fail(`Project ${name} has no preview commands; add projects.${name}.preview (see docs/agents/project-configuration.md#preview-deploys).`);
const clone = resolve("projects", name);
if (!existsSync(resolve(clone, ".git"))) fail(`No main clone at ${clone}; run pnpm clone ${name} first.`);

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

if (action === "install") {
  const file = await installPreviewHook(clone, project.defaultBranch).catch((error: unknown) => fail(describe(error)));
  console.log(`Installed ${file}. Pushes to any branch except ${project.defaultBranch} now queue a preview.`);
} else {
  const dryRun = flags.includes("--dry-run");
  // The processor holds the deploy key, so a person starts it; the secret guard stops Claude sooner, this covers other agents and background jobs.
  if (!dryRun && !process.stdin.isTTY) fail("pnpm preview:process runs only in the owner's own terminal. Agents may add --dry-run.");
  if (!(await previewHookInstalled(clone))) console.warn(`warning: the preview hook is not active in ${clone}, so pushes queue nothing; run pnpm preview:install ${name}.`);
  const step = createPreviewProcessor({ ...project, preview }, { clone, dryRun });
  // Ctrl-C also reaches the running command; this lets its checkout be removed. A second one exits at once.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  const once = dryRun || flags.includes("--once");
  if (!once) console.log(`Watching for pushes to ${name}. Press Ctrl-C to stop.`);
  while (!stop.signal.aborted) {
    const result = await step().catch((error: unknown) => {
      console.error(`Preview check failed: ${describe(error)}`);
      return "error" as const;
    });
    if (once && (result === "failed" || result === "error")) process.exitCode = 1;
    if (result === "done" || result === "failed") continue;
    if (once) break;
    await sleep(30_000, undefined, { signal: stop.signal }).catch(() => undefined);
  }
}
