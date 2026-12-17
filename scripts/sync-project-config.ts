import { join, resolve } from "node:path";
import { openCustodyStore } from "../src/custody-store.js";
import { backupProjectConfig, projectConfigRecordId, restoreProjectConfig } from "../src/project-config-sync.js";

const repoRoot = resolve(import.meta.dirname, "..");
const publicConfigPath = join(repoRoot, "projects.yml");
const localConfigPath = join(repoRoot, "projects.local.yml");

const [command, ...args] = process.argv.slice(2);
const replace = args.includes("--replace");
const fail = (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
};
// Open the store inside the chain so an unknown provider reaches fail().
if (command === "backup") Promise.resolve().then(() => backupProjectConfig(openCustodyStore(), publicConfigPath, localConfigPath, replace)).then(() => console.log(`stored encrypted project configuration ${projectConfigRecordId}`)).catch(fail);
else if (command === "restore") Promise.resolve().then(() => restoreProjectConfig(openCustodyStore(), publicConfigPath, localConfigPath, replace)).then(() => console.log("restored projects.local.yml")).catch(fail);
else {
  console.error("usage: sync-project-config <backup|restore> [--replace]");
  process.exitCode = 1;
}
