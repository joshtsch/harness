import { resolve } from "node:path";
import { openCustodyStore } from "../src/custody-store.js";
import { rotateCustodyRecord } from "../src/secure-record-custody.js";
import { cleanupRotatedSecureRecord, rootFromEnvironment } from "../src/secure-records.js";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function run(): Promise<void> {
  const command = process.argv[2] === "--" ? process.argv[3] : process.argv[2];
  const recordId = option("--record-id");
  if (!recordId || !["rotate", "cleanup"].includes(command ?? "")) throw new Error("usage: secure-rotate <rotate|cleanup> --record-id <id> --confirm");
  if (!process.argv.includes("--confirm")) throw new Error("explicit --confirm is required");
  const root = rootFromEnvironment(resolve(import.meta.dirname, ".."));
  if (command === "cleanup") {
    await cleanupRotatedSecureRecord(root, recordId);
    console.log(`cleaned up rollback ciphertext for ${recordId}`);
    return;
  }
  await rotateCustodyRecord(openCustodyStore(), root, recordId);
  console.log(`rotated ${recordId}; rollback ciphertext remains until secure-rotate cleanup`);
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
