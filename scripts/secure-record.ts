import { join, resolve } from "node:path";
import { openCustodyStore } from "../src/custody-store.js";
import { loadProjectsConfig } from "../src/project-config.js";
import { listCustodyRecords, readCustodyRecord, writeCustodyRecord } from "../src/secure-record-custody.js";
import { parseActor, recipientFromEnvironment, rootFromEnvironment } from "../src/secure-records.js";

const repoRoot = resolve(import.meta.dirname, "..");
const rawArgs = process.argv.slice(2);
const [command, ...args] = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

function option(name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

async function actor() {
  const value = option("--actor");
  if (!value?.startsWith("project:")) return parseActor(value);
  const projectName = value.slice("project:".length);
  const projects = await loadProjectsConfig(join(repoRoot, "projects.yml"));
  const project = projects[projectName];
  if (!project) throw new Error(`unknown project: ${projectName}`);
  return parseActor(value, project.businessLines);
}

async function run(): Promise<void> {
  const root = rootFromEnvironment(repoRoot);
  if (command === "list") {
    const authorizedActor = await actor();
    if (!args.includes("--authorize")) throw new Error("secure-record lists require --authorize");
    for (const record of await listCustodyRecords(openCustodyStore(), root, authorizedActor)) console.log(record);
    return;
  }
  const recordId = args[0];
  if (!recordId) throw new Error("record id is required");
  if (command === "read") {
    const authorizedActor = await actor();
    if (!args.includes("--authorize")) throw new Error("secure-record reads require --authorize");
    process.stdout.write(await readCustodyRecord(openCustodyStore(), root, recordId, authorizedActor));
    return;
  }
  if (command === "write") {
    const input = option("--input");
    if (!input) throw new Error("--input is required");
    await writeCustodyRecord(openCustodyStore(), root, recordId, input, recipientFromEnvironment());
    console.log(`stored encrypted secure note ${recordId}`);
    return;
  }
  throw new Error("usage: secure-record <list|read|write> [record-id] [options]");
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
